// Deletes a recipe's old image from Cloudinary after it was replaced or removed, or the recipe deleted.
// Runs on Netlify because Cloudinary deletes need the API secret, which can't ship to the browser.
//
// POST /.netlify/functions/delete-recipe-image
//   Authorization: Bearer <Firebase ID token>
//   body: { "recipeId": "...", "publicId": "..." }
//
// Allowed only when the image belongs to the recipe's Cloudinary folder and either the recipe was
// deleted, or the caller owns it (or is an admin) and it no longer uses the image.
//
// Env vars (Netlify site settings): FIREBASE_API_KEY, FIREBASE_PROJECT_ID, CLOUDINARY_CLOUD_NAME,
// CLOUDINARY_API_KEY, CLOUDINARY_API_SECRET, optional ADMIN_EMAILS (comma-separated).
import { createHash } from 'node:crypto';

export default async (req) => {
  if (req.method !== 'POST') {
    return json(405, { error: 'Method not allowed' });
  }
  const env = readEnv();
  if (!env) {
    return json(500, { error: 'Server is missing configuration' });
  }

  const idToken = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  let body;
  try {
    body = await req.json();
  } catch {
    return json(400, { error: 'Invalid JSON' });
  }
  const { recipeId, publicId } = body ?? {};
  if (!idToken || !isSafeId(recipeId) || !isSafePublicId(publicId)) {
    return json(400, { error: 'Missing token, recipeId or publicId' });
  }

  const user = await lookupFirebaseUser(env, idToken);
  if (!user) {
    return json(401, { error: 'Not signed in' });
  }

  const { status: recipeStatus, recipe } = await readRecipe(env, idToken, recipeId);
  if (recipe) {
    // Only a verified email counts, so an unverified account can't claim an admin address.
    const isAdmin =
      user.emailVerified && !!user.email && env.adminEmails.includes(user.email.toLowerCase());
    if (recipe.ownerId !== user.uid && !isAdmin) {
      return json(403, { error: 'Not your recipe' });
    }
    if (recipe.imagePath === publicId) {
      return json(409, { error: 'The recipe still uses this image' });
    }
  } else if (recipeStatus !== 404) {
    return json(502, { error: `Could not read the recipe (HTTP ${recipeStatus})` });
  }
  // recipeStatus 404: the recipe was deleted, so nothing can still use images in its folder.
  // The owner can't be checked anymore; the folder check below still limits it to that recipe.

  const lookup = await getCloudinaryAsset(env, publicId);
  if (lookup.status === 404) {
    return json(200, { deleted: false, reason: 'already gone' });
  }
  // Any other failure (wrong API key, rate limit, outage) is reported, so the browser logs it.
  if (!lookup.asset || lookup.asset.public_id !== publicId) {
    return json(502, { error: `Cloudinary lookup failed (HTTP ${lookup.status})` });
  }
  const asset = lookup.asset;
  // Depending on the account's folder mode, the folder is part of the public ID or kept in asset_folder.
  const folder = `recipe-images/${recipeId}`;
  if (!publicId.startsWith(`${folder}/`) && asset.asset_folder !== folder) {
    return json(403, { error: 'Image does not belong to this recipe' });
  }

  const result = await destroyCloudinaryAsset(env, publicId);
  return json(200, { deleted: result === 'ok', result });
};

function readEnv() {
  const e = process.env;
  const required = [
    'FIREBASE_API_KEY',
    'FIREBASE_PROJECT_ID',
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET',
  ];
  if (required.some((key) => !e[key])) {
    return null;
  }
  return {
    firebaseApiKey: e.FIREBASE_API_KEY,
    projectId: e.FIREBASE_PROJECT_ID,
    cloudName: e.CLOUDINARY_CLOUD_NAME,
    cloudinaryKey: e.CLOUDINARY_API_KEY,
    cloudinarySecret: e.CLOUDINARY_API_SECRET,
    adminEmails: (e.ADMIN_EMAILS ?? '')
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  };
}

/** Every path segment must be plain characters: no "..", empty or encoded segments that could point elsewhere. */
function isSafePublicId(id) {
  return (
    typeof id === 'string' &&
    id.length <= 512 &&
    id.split('/').every((part) => part !== '..' && /^[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(part))
  );
}

function isSafeId(id) {
  return typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id);
}

/** Firebase checks the ID token here; an invalid or expired token returns an error. */
async function lookupFirebaseUser(env, idToken) {
  const res = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${env.firebaseApiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    },
  );
  if (!res.ok) {
    return null;
  }
  const user = (await res.json()).users?.[0];
  return user
    ? { uid: user.localId, email: user.email ?? null, emailVerified: user.emailVerified === true }
    : null;
}

/** Read as the caller, so Firestore security rules still apply. */
async function readRecipe(env, idToken, recipeId) {
  const res = await fetch(
    `https://firestore.googleapis.com/v1/projects/${env.projectId}/databases/(default)/documents/recipes/${recipeId}`,
    { headers: { Authorization: `Bearer ${idToken}` } },
  );
  if (!res.ok) {
    return { status: res.status, recipe: null };
  }
  const fields = (await res.json()).fields ?? {};
  return {
    status: res.status,
    recipe: {
      ownerId: fields.ownerId?.stringValue ?? null,
      imagePath: fields.imagePath?.stringValue ?? null,
    },
  };
}

/** Returns the HTTP status, plus the asset when Cloudinary found it. */
async function getCloudinaryAsset(env, publicId) {
  const auth = Buffer.from(`${env.cloudinaryKey}:${env.cloudinarySecret}`).toString('base64');
  const res = await fetch(
    `https://api.cloudinary.com/v1_1/${env.cloudName}/resources/image/upload/${publicId
      .split('/')
      .map(encodeURIComponent)
      .join('/')}`,
    { headers: { Authorization: `Basic ${auth}` } },
  );
  return { status: res.status, asset: res.ok ? await res.json() : null };
}

async function destroyCloudinaryAsset(env, publicId) {
  const timestamp = Math.floor(Date.now() / 1000);
  // Signature: the signed params sorted by name, joined as a query string, then the secret, SHA-1.
  const toSign = `invalidate=true&public_id=${publicId}&timestamp=${timestamp}`;
  const signature = createHash('sha1').update(toSign + env.cloudinarySecret).digest('hex');
  const form = new URLSearchParams({
    public_id: publicId,
    invalidate: 'true', // also clear the CDN copy
    timestamp: String(timestamp),
    api_key: env.cloudinaryKey,
    signature,
  });
  const res = await fetch(`https://api.cloudinary.com/v1_1/${env.cloudName}/image/destroy`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  return data.result ?? `http ${res.status}`;
}

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
