const channel =
  typeof BroadcastChannel === 'undefined'
    ? undefined
    : new BroadcastChannel('hyllahq-dev-user-switch');
const local = new EventTarget();

export const onDevUserSwitch = (listener: (initiatedHere: boolean) => void) => {
  local.addEventListener('switch', () => listener(true));
  channel?.addEventListener('message', () => listener(false));
};

export const notifyDevUserSwitch = () => {
  channel?.postMessage(null);
  local.dispatchEvent(new Event('switch'));
};
