/**
 * Toast stack (mockup `.toast-stack` / `.toast`): shows `state.ui.toast`;
 * clicking dismisses it, App clears it automatically after 4s.
 */

import { actions, type ToastMessage } from '../core/appStore';

export function ToastStack({ toast }: { toast: ToastMessage | null }) {
  if (!toast) return null;
  return (
    <div className="toast-stack" aria-live="polite">
      <div
        className={`toast ${toast.kind}`}
        role="status"
        title="Dismiss"
        onClick={() => actions.clearToast()}
      >
        {toast.text}
      </div>
    </div>
  );
}
