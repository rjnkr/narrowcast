// Copy this file to config.js (kept out of git, like .env) and fill in the
// real values for this kiosk's deployment.
window.MCSSE_KIOSK_CONFIG = {
  // Base URL of the narrowcast server this kiosk loads its slides from.
  narrowcastUrl: 'http://narrowcast.local:3001',
  // Must match MCSSE_CREDENTIALS_TOKEN in narrowcast's .env.
  token: '',
};
