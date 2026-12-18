/*
 * Runtime configuration for the USTC Strangers frontend.
 *
 * Same-origin deployment (Express serves this folder, or you use `vercel dev`
 * style rewrites): leave SERVER_URL empty. The client will talk to the origin
 * that served the page.
 *
 * Split deployment (frontend on Vercel / Netlify / GitHub Pages, backend on
 * Render): set SERVER_URL to your backend's HTTPS origin, with no trailing slash.
 * Example:
 *   window.USTC_CONFIG = { SERVER_URL: "https://ustc-strangers-api.onrender.com" };
 *
 * This file is public. Never put secrets here.
 */
window.USTC_CONFIG = {
  SERVER_URL: ""
};
