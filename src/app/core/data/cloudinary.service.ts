import { inject, Injectable } from '@angular/core';
import { Auth } from '@angular/fire/auth';
import { environment } from '../../../environments/environment';

@Injectable({ providedIn: 'root' })
export class CloudinaryService {
  private readonly auth = inject(Auth);

  async uploadRecipeImage(recipeId: string, file: File): Promise<{ url: string; path: string }> {
    const { cloudName, uploadPreset } = environment.cloudinary;
    const formData = new FormData();
    formData.append('file', file);
    formData.append('upload_preset', uploadPreset);
    formData.append('folder', `recipe-images/${recipeId}`);

    const response = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
      method: 'POST',
      body: formData,
    });
    if (!response.ok) {
      throw new Error(`Cloudinary upload failed: ${response.status} ${response.statusText}`);
    }
    const data = (await response.json()) as { secure_url: string; public_id: string };
    return { url: data.secure_url, path: data.public_id };
  }

  /**
   * Deletes an image the recipe no longer uses (call it after the recipe is saved without it).
   * Done by a Netlify function, because Cloudinary deletes need the API secret.
   * Best effort: a failure only leaves an unused file behind, so it's logged, not thrown.
   */
  async deleteUnusedRecipeImage(recipeId: string, publicId: string): Promise<void> {
    try {
      const idToken = await this.auth.currentUser?.getIdToken();
      if (!idToken) {
        return;
      }
      const response = await fetch('/.netlify/functions/delete-recipe-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
        body: JSON.stringify({ recipeId, publicId }),
      });
      if (!response.ok) {
        console.warn('Could not delete old recipe image', response.status, await response.text());
      }
    } catch (error) {
      console.warn('Could not delete old recipe image', error);
    }
  }
}
