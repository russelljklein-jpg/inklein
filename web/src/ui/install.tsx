/**
 * Getting Inklein as an app: an icon on the home screen or in the Dock, its own window, no address bar, opens
 * offline. Each browser does it differently, so the steps shown are the ones for this device. Chrome and Edge
 * (computers and Android) offer a one-tap install; iPhone and Mac Safari need two taps the page can only describe.
 * The icon is drawn in the student's accent (lib/look).
 */
import { signal } from '@preact/signals';
import { profile } from '../data/store';
import { route } from './router';
import { look, iconAccent } from '../lib/look';
import { Modal } from './kit';
import { Icon } from './icons';
import { isDesktop } from '../lib/desktop';

interface InstallPrompt extends Event { prompt(): Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> }

/** Chrome and Edge hand over their install prompt; holding it lets the button show the real install dialog. */
const deferred = signal<InstallPrompt | null>(null);
export const installOpen = signal(false);
const installedNow = signal(false);
addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred.value = e as InstallPrompt; });
addEventListener('appinstalled', () => { deferred.value = null; installedNow.value = true; });

export const standalone = () => matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;

type Where = 'iphone' | 'ipad' | 'android' | 'mac-safari' | 'chromium' | 'firefox' | 'other';
export function where(): Where {
  const ua = navigator.userAgent;
  if (/iPhone|iPod/.test(ua)) return 'iphone';
  if (/iPad/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)) return 'ipad';
  if (/Android/.test(ua)) return 'android';
  if (/Firefox\//.test(ua)) return 'firefox';
  if (/Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|Edg\//.test(ua)) return 'mac-safari';
  if (/Chrome|Chromium|Edg\//.test(ua)) return 'chromium';
  return 'other';
}

/** Whether there's anything to offer here (not already running as the app). */
export const canInstall = () => !standalone() && !installedNow.value && !isDesktop;

/** The desktop app's files (.github/workflows/desktop.yml publishes them under these names). */
const RELEASES = 'https://github.com/russelljklein-jpg/inklein/releases/latest/download/';
const computer = (): 'mac' | 'windows' | null => { const ua = navigator.userAgent; if (/Windows NT/.test(ua)) return 'windows'; if (/Macintosh/.test(ua) && navigator.maxTouchPoints <= 1) return 'mac'; return null; };

/** Safari's Share icon, drawn the way it looks, so the instructions match the button. */
const ShareGlyph = () => <svg class="share-glyph" viewBox="0 0 24 24" aria-label="Share"><path d="M8 9H6.5A1.5 1.5 0 0 0 5 10.5v9A1.5 1.5 0 0 0 6.5 21h11a1.5 1.5 0 0 0 1.5-1.5v-9A1.5 1.5 0 0 0 17.5 9H16M12 3v11M8.5 6.5 12 3l3.5 3.5" /></svg>;

function AppTile({ size = 44 }: { size?: number }) {
  const p = look.value;
  return <img class="app-tile" src={`${import.meta.env.BASE_URL}icons/${iconAccent(p).slice(1)}/icon-192.png`} width={size} height={size} alt="" />;
}

function Steps() {
  const w = where();
  if (installedNow.value) return <p>Installed. Open Inklein from your apps from now on.</p>;
  if (deferred.value) return (
    <div class="stack" style={{ gap: 10 }}>
      <p>Inklein gets its own window and icon{w === 'android' ? ' on your home screen' : ''}, and opens to your last sync even offline.</p>
      <button class="btn primary big" onClick={async () => { const e = deferred.value!; await e.prompt(); const r = await e.userChoice; if (r.outcome === 'accepted') deferred.value = null; }}><Icon name="download" />Install Inklein</button>
    </div>
  );
  const ol = (items: preact.ComponentChildren[]) => <ol class="install-steps">{items.map((x, i) => <li key={i}>{x}</li>)}</ol>;
  switch (w) {
    case 'iphone': return ol([<>Tap <ShareGlyph /> <b>Share</b> at the bottom of Safari.</>, <>Scroll down and tap <b>Add to Home Screen</b>.</>, <>Tap <b>Add</b>.</>]);
    case 'ipad': return ol([<>Tap <ShareGlyph /> <b>Share</b> at the top of Safari.</>, <>Tap <b>Add to Home Screen</b>, then <b>Add</b>.</>]);
    case 'mac-safari': return ol([<>In the menu bar, choose <b>File</b>, then <b>Add to Dock</b>.</>, <>Click <b>Add</b>. Inklein shows up in your Dock and Launchpad.</>]);
    case 'android': return ol([<>Tap the <b>⋮</b> menu in Chrome.</>, <>Tap <b>Install app</b> (or <b>Add to Home screen</b>).</>]);
    case 'chromium': return ol([<>Click the install icon at the right end of the address bar, or open the <b>⋮</b> menu.</>, <>Choose <b>Install Inklein</b>.</>]);
    case 'firefox': return <p>Firefox can't install web apps. Open Inklein in Chrome, Edge or Safari to install it.</p>;
    default: return <p>Open Inklein in Safari, Chrome or Edge to install it.</p>;
  }
}

/**
 * Mac and Windows can also download the desktop app. Until it's signed, a Mac asks for an administrator's
 * password the first time it opens, so on a Mac the browser install (no password, no download) comes first.
 */
function Download() {
  const c = computer();
  if (!c) return null;
  return (
    <div class={'install-dl ' + c}>
      {c === 'mac' && <p class="small"><b>Or download the Mac app.</b> It needs an administrator's password the first time it opens.</p>}
      <a class={'btn big ' + (c === 'mac' ? '' : 'primary')} href={RELEASES + (c === 'mac' ? 'Inklein-mac.dmg' : 'Inklein-windows.exe')} download><Icon name="download" />Download for {c === 'mac' ? 'Mac' : 'Windows'}</a>
      <p class="small muted">{c === 'mac'
        ? 'Open the file and drag Inklein to your Desktop or Applications. The first time, open System Settings, Privacy & Security, and click Open Anyway.'
        : 'Run the file to install. It installs just for you, no administrator needed. If Windows says it protected your PC, click More info, then Run anyway.'}</p>
      {c === 'windows' && <p class="small"><b>Or install from this browser:</b></p>}
    </div>
  );
}

/** The install steps for this device, opened from You > General. */
export function InstallSheet() {
  if (!installOpen.value) return null;
  return (
    <Modal title="Get the app" onClose={() => (installOpen.value = false)}>
      <div class="install-head"><AppTile size={56} /><div><b>Inklein</b><p class="small muted">The icon uses your accent color. Pick a different one in You &gt; Look first if you want.</p></div></div>
      {computer() === 'mac' ? <><Steps /><Download /></> : <><Download /><Steps /></>}
    </Modal>
  );
}

const SNOOZE = 'ik.install.snooze', VISITS = 'ik.visits';
const visits = (() => { try { const n = Number(localStorage.getItem(VISITS) || 0) + 1; localStorage.setItem(VISITS, String(n)); return n; } catch { return 1; } })();
const banner = signal((() => { try { return Date.now() > Number(localStorage.getItem(SNOOZE) || 0); } catch { return false; } })());

/**
 * iPhone and iPad only: Safari never offers to install, so a quiet card at the bottom says how. From the second
 * visit, after setup, and once dismissed it stays away for three weeks.
 */
export function IosInstallBanner() {
  const w = where();
  if ((w !== 'iphone' && w !== 'ipad') || !banner.value || standalone() || visits < 2) return null;
  if (!profile.value?.onboarding?.done || route.value.parts[0] === 'onboarding' || installOpen.value) return null;
  const close = () => { banner.value = false; try { localStorage.setItem(SNOOZE, String(Date.now() + 21 * 86_400_000)); } catch { /* private mode */ } };
  return (
    <div class="ios-install" role="complementary" aria-label="Add Inklein to your Home Screen">
      <AppTile size={40} />
      <div class="grow"><b>Put Inklein on your Home Screen</b><span>Tap <ShareGlyph /> then <b>Add to Home Screen</b>.</span></div>
      <button class="iconbtn" aria-label="Not now" onClick={close}><Icon name="close" /></button>
    </div>
  );
}
