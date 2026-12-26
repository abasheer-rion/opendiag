# Security

Please report a security problem privately. On GitHub, open the repository's **Security** tab and choose **Report a vulnerability** (a private security advisory): https://github.com/abasheer-rion/opendiag/security/advisories/new

Do not post it in a public issue. Never include a car number (VIN), a password, a key or a backup file.

What is in scope: the Mac app (OpenDiag Pro), the adapter link, the website and the download path.

What is not a vulnerability: the car's own diagnostic protocol has no login and no encryption, so anyone with access to the cable, the bus or the adapter's network can talk to the car. See `docs/design/pro-link-security.md` for what the app does about that and what it cannot.

You will get an answer through the advisory. Fixes are released with a note in the changelog; a reporter is named only if they ask.
