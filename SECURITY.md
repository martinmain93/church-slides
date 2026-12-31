# Security

Please report security problems privately, not in a public issue. Use
**Report a vulnerability** on the repository's Security tab (GitHub's private
vulnerability reporting), or email martinmain93@gmail.com.

Include what you found, how to reproduce it, and which version and platform
you used. You'll get a reply within a week. Please give us a reasonable chance
to ship a fix before you publish anything.

Worth knowing when you look:

- The app runs services offline. Its network surfaces are the band and leader
  screens on the local network, laptop-to-laptop service sharing, the online
  band relay (`relay/`), the in-app updater, and error reports and usage
  statistics. The app asks about both when it's first opened, with error
  reports already ticked, and sends neither before that's answered. The web app
  sends error reports unless they're turned off. Signing in to an organization
  adds its online features: a shared library, Ask, spoken requests and
  listening online.
- Updates are signed; the app installs only updates signed by the project's
  key (public half in `src-tauri/tauri.conf.json`).
- Only the latest release gets security fixes.
