import { ISSUES, REPORT, UPDATED } from "./Legal.tsx";

export function Privacy() {
  return (
    <>
      <h1>Privacy policy</h1>
      <p>Last updated {UPDATED}. This covers opendiag.endyland.com. An account is optional. The site has no ads and no analytics.</p>

      <h2>What stays in your browser</h2>
      <p>This is kept on your device and is not sent to us:</p>
      <ul>
        <li>Your list of cars, including any VIN.</li>
        <li>The last reading from your car (VIN, code counts and time). It is dropped when you register it or sign out, and ignored after an hour.</li>
        <li>Saved scans, up to 20: VIN, odometer, the computers found and their identification, fault codes and the values saved with them. You can delete them on the Scan page.</li>
        <li>Which sensors you ticked. Recorded sensor values are only in the open tab until you download them.</li>
        <li>Files, photos and service records you add.</li>
        <li>Data logs, backups, simulated car settings and battery notes.</li>
        <li>Your theme and view choices.</li>
        <li>If you sign in, your session and which cars came from your account.</li>
        <li>In the demo, the car you picked and its simulated scans, until the tab closes.</li>
      </ul>
      <p>The site's own code uses browser storage, not cookies.</p>

      <h2>What an account stores</h2>
      <ul>
        <li>Your email address.</li>
        <li>Your password, stored only as a hash.</li>
        <li>Account records, such as when it was made and when you signed in.</li>
        <li>Each car you register: chassis code, model, year, fuel, tune, VIN and the date added.</li>
      </ul>
      <p>We use this to sign you in and to show your cars on your devices. Database rules limit each account to its own cars. The people who run the database can access it.</p>

      <h2>Who else handles data</h2>
      <ul>
        <li><a href="https://supabase.com/privacy">Supabase</a> holds accounts and registered cars.</li>
        <li><a href="https://resend.com/legal/privacy-policy">Resend</a> sends account emails, so it receives your email address and the message.</li>
        <li><a href="https://www.cloudflare.com/privacypolicy/">Cloudflare</a> hosts the site.</li>
        <li>NHTSA, a US government agency, is asked for recalls when the app shows a car. The request carries the make, model and year, never the VIN. NHTSA can see your IP address.</li>
        <li><a href="https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement">GitHub</a> handles anything you post there.</li>
      </ul>
      <p>These services keep their own technical records, such as IP addresses and request times. We do not sell your data.</p>

      <h2>Get a copy</h2>
      <ul>
        <li>In the web app, the documents screen exports your files and service log. Reports and logs can be downloaded too.</li>
        <li>On your account page, under Privacy and data, Download my data saves your email, registered cars and this browser's cars as a file.</li>
      </ul>

      <h2>Delete it</h2>
      <ul>
        <li>Account: on your account page, under Privacy and data, choose Delete account. This removes the account and its registered cars.</li>
        <li>Browser data: clear this site's data in your browser settings.</li>
        <li>The services above may keep records or backups for longer, under their own policies.</li>
      </ul>

      <h2>Contact</h2>
      <p>Questions: <a href={ISSUES}>open an issue on GitHub</a>. Issues are public, so never include a VIN, password or email address. For a security problem, <a href={REPORT}>report it privately</a>.</p>

      <h2>Changes</h2>
      <p>If this policy changes, the date at the top changes too.</p>
    </>
  );
}
