// Cookies on loopback are shared across ports. Keep this browser's offline
// day marker separate for each local installation.
export const offlineSessionCookie = ({ port, protocol }: Pick<URL, 'port' | 'protocol'>) =>
  `glove_offline_session_${port || (protocol === 'https:' ? '443' : '80')}`
