import { computed, inject, Injectable, signal } from '@angular/core';
import { MatSnackBar } from '@angular/material/snack-bar';

/** Chrome/Edge event that lets us open the browser's "Install app" prompt from our own button. */
interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const IOS_INSTALL_HINT_SEEN_KEY = 'iosInstallHintSeen';
const BROWSER_MENU_HINT =
  'To install: open the browser menu (⋮) and choose "Install app" or "Add to Home screen".';

/**
 * "Install app" button: adds the site to the phone's home screen (manifest only, no service worker).
 * Android/desktop get the browser's install prompt; iPhone can't be prompted, so we show how to do it.
 * Created at app start (app.config.ts) so the early `beforeinstallprompt` event isn't missed.
 */
@Injectable({ providedIn: 'root' })
export class InstallAppService {
  private readonly snackBar = inject(MatSnackBar);

  /** The browser's prompt; it can be opened only once, so it's cleared when used. */
  private readonly installPrompt = signal<BeforeInstallPromptEvent | null>(null);
  /** Stays true after the prompt was used (e.g. the user tapped Cancel), so the button can explain the browser menu. */
  private readonly browserCanInstall = signal(false);
  private readonly isInstalled = signal(isRunningAsInstalledApp());
  private readonly isIphone = isIosDevice();
  /** Safari can't tell us the app was added to the home screen, so we stop showing the button after the hint is seen once. */
  private readonly iosHintSeen = signal(readIosHintSeen());

  readonly showInstall = computed(
    () => !this.isInstalled() && (this.browserCanInstall() || (this.isIphone && !this.iosHintSeen())),
  );

  constructor() {
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault(); // keep the event so our button can open the prompt
      this.installPrompt.set(event as BeforeInstallPromptEvent);
      this.browserCanInstall.set(true);
    });
    window.addEventListener('appinstalled', () => {
      this.installPrompt.set(null);
      this.isInstalled.set(true);
    });
  }

  async install(): Promise<void> {
    const installPrompt = this.installPrompt();
    if (installPrompt) {
      this.installPrompt.set(null); // clear it before a second tap can reuse it
      try {
        await installPrompt.prompt();
      } catch {
        this.showMessage(`Could not open the install prompt. ${BROWSER_MENU_HINT}`);
      }
      return;
    }
    if (this.isIphone) {
      this.showMessage(
        'To install: tap the Share button, then "Add to Home Screen". From WhatsApp, open the link in Safari first.',
      );
      saveIosHintSeen();
      this.iosHintSeen.set(true);
      return;
    }
    // The prompt was already used on this page (e.g. the user tapped Cancel).
    this.showMessage(BROWSER_MENU_HINT);
  }

  private showMessage(message: string): void {
    this.snackBar.open(message, 'OK', { duration: 10000 });
  }
}

function isRunningAsInstalledApp(): boolean {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true
  );
}

function isIosDevice(): boolean {
  const isIpadOnDesktopMode = navigator.userAgent.includes('Macintosh') && navigator.maxTouchPoints > 1;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || isIpadOnDesktopMode;
}

function readIosHintSeen(): boolean {
  try {
    return localStorage.getItem(IOS_INSTALL_HINT_SEEN_KEY) === 'true';
  } catch {
    return false;
  }
}

function saveIosHintSeen(): void {
  try {
    localStorage.setItem(IOS_INSTALL_HINT_SEEN_KEY, 'true');
  } catch {}
}
