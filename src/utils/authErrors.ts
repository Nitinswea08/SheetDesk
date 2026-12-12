export type GoogleAuthErrorCode =
  | 'popup-closed'
  | 'popup-cancelled'
  | 'popup-blocked'
  | 'unauthorized-domain'
  | 'network-error'
  | 'account-exists'
  | 'unknown';

export interface ClassifiedGoogleAuthError {
  code: GoogleAuthErrorCode;
  rawCode: string | null;
  message: string;
  isCancellation: boolean;
  suggestNewTab: boolean;
}

export class GoogleAuthPopupError extends Error {
  readonly authCode: GoogleAuthErrorCode;
  readonly rawCode: string | null;
  readonly isCancellation: boolean;
  readonly suggestNewTab: boolean;

  constructor(info: ClassifiedGoogleAuthError) {
    super(info.message);
    this.name = 'GoogleAuthPopupError';
    this.authCode = info.code;
    this.rawCode = info.rawCode;
    this.isCancellation = info.isCancellation;
    this.suggestNewTab = info.suggestNewTab;
  }
}

function extractFirebaseErrorCode(error: unknown): string | null {
  if (error && typeof error === 'object' && 'code' in error) {
    const code = (error as { code?: unknown }).code;
    if (typeof code === 'string' && code.trim()) {
      return code.trim();
    }
  }
  const msg = error instanceof Error ? error.message : String(error ?? '');
  const match = msg.match(/\((auth\/[a-z0-9-]+)\)/i);
  if (match?.[1]) {
    return match[1].toLowerCase();
  }
  return null;
}

export function classifyGoogleAuthError(error: unknown): ClassifiedGoogleAuthError {
  if (error instanceof GoogleAuthPopupError) {
    return {
      code: error.authCode,
      rawCode: error.rawCode,
      message: error.message,
      isCancellation: error.isCancellation,
      suggestNewTab: error.suggestNewTab,
    };
  }

  const rawCode = extractFirebaseErrorCode(error);

  switch (rawCode) {
    case 'auth/popup-closed-by-user':
      return {
        code: 'popup-closed',
        rawCode,
        message:
          'Google sign-in popup was closed before completing. Allow popups for this site and try again, or open SheetDesk in a new tab.',
        isCancellation: true,
        suggestNewTab: true,
      };
    case 'auth/cancelled-popup-request':
      return {
        code: 'popup-cancelled',
        rawCode,
        message: 'A previous Google sign-in popup was cancelled. Click Sign in with Google to try again.',
        isCancellation: true,
        suggestNewTab: false,
      };
    case 'auth/popup-blocked':
      return {
        code: 'popup-blocked',
        rawCode,
        message:
          'Your browser blocked the Google sign-in popup. Please allow popups for this site or open SheetDesk in a new tab.',
        isCancellation: false,
        suggestNewTab: true,
      };
    case 'auth/unauthorized-domain':
      return {
        code: 'unauthorized-domain',
        rawCode,
        message:
          'This domain is not authorized for Google Sign-In in Firebase Authentication. Open SheetDesk from its authorized URL or add this domain in Firebase Console.',
        isCancellation: false,
        suggestNewTab: false,
      };
    case 'auth/network-request-failed':
      return {
        code: 'network-error',
        rawCode,
        message: 'Network error while connecting to Google. Check your internet connection and try again.',
        isCancellation: false,
        suggestNewTab: false,
      };
    case 'auth/account-exists-with-different-credential':
      return {
        code: 'account-exists',
        rawCode,
        message: 'An account already exists with this email using a different sign-in method.',
        isCancellation: false,
        suggestNewTab: false,
      };
    default: {
      const rawMsg = error instanceof Error ? error.message : '';
      const cleaned = rawMsg.replace(/^Firebase:\s*Error\s*\([^)]*\)\.?\s*/i, '').trim();
      return {
        code: 'unknown',
        rawCode,
        message: cleaned || 'Google sign-in could not be completed. Please try again.',
        isCancellation: false,
        suggestNewTab: false,
      };
    }
  }
}
