import { useState } from 'react';
import { Download, Share, SquarePlus, MoreVertical, CheckCircle2 } from 'lucide-react';
import { Modal } from './Modal';
import { promptInstall, useInstall } from '../lib/pwa';

/** "Install app" button: one click where the browser supports it, otherwise step-by-step instructions. */
export function InstallAppButton({ className = 'btn btn-ghost btn-sm', label = 'Install app' }: { className?: string; label?: string }) {
  const { canPrompt, installed, ios } = useInstall();
  const [help, setHelp] = useState(false);
  if (installed) return null;
  return (
    <>
      <button type="button" className={className} onClick={() => (canPrompt ? promptInstall() : setHelp(true))}>
        <Download size={15} /> {label}
      </button>
      <Modal open={help} onClose={() => setHelp(false)} title="Install the app" subtitle="Put Studio Manager on your home screen or desktop, like any other app." size="sm" footer={<button className="btn btn-primary" onClick={() => setHelp(false)}>Got it</button>}>
        <div className="install-steps">
          {ios ? (
            <section>
              <h4>iPhone & iPad (Safari)</h4>
              <ol>
                <li>
                  Tap the <Share size={14} /> <strong>Share</strong> button.
                </li>
                <li>
                  Choose <SquarePlus size={14} /> <strong>Add to Home Screen</strong>, then <strong>Add</strong>.
                </li>
              </ol>
            </section>
          ) : (
            <>
              <section>
                <h4>Android (Chrome, Samsung Internet)</h4>
                <ol>
                  <li>
                    Tap the <MoreVertical size={14} /> menu.
                  </li>
                  <li>
                    Choose <strong>Install app</strong> or <strong>Add to Home screen</strong>.
                  </li>
                </ol>
              </section>
              <section>
                <h4>Computer (Chrome or Edge)</h4>
                <ol>
                  <li>
                    Click the install icon <Download size={14} /> at the right of the address bar, or open the browser menu and choose <strong>Install Studio Manager</strong>.
                  </li>
                </ol>
              </section>
              <section>
                <h4>iPhone & iPad</h4>
                <ol>
                  <li>
                    Open this site in <strong>Safari</strong>, tap <Share size={14} /> <strong>Share</strong> → <strong>Add to Home Screen</strong>.
                  </li>
                </ol>
              </section>
            </>
          )}
          <p className="small faint">
            <CheckCircle2 size={13} /> The app opens in its own window and works offline. It uses the same data as this browser on this device.
          </p>
        </div>
      </Modal>
    </>
  );
}
