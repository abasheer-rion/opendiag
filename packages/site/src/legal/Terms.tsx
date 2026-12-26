import { ISSUES, LICENSE, UPDATED } from "./Legal.tsx";

export function Terms() {
  return (
    <>
      <h1>Terms</h1>
      <p>Last updated {UPDATED}. By using this site or making an account, you agree to these terms.</p>

      <h2>What OpenDiag is</h2>
      <p>A free, open-source project for car diagnostics and coding. The code is under the <a href={LICENSE}>Apache License 2.0</a>. That licence governs copying and changing the code. Car photos have their own licences, listed in the <a href="/credits/">photo credits</a>.</p>

      <h2>Your car, your responsibility</h2>
      <ul>
        <li>Use OpenDiag only on your own car, or with the owner's permission.</li>
        <li>You use it at your own risk. Changing a car's settings can cause faults, affect its warranty or make it unfit for the road.</li>
        <li>Follow the laws where you drive. Do not use it on a moving car.</li>
        <li>Much of the car data is unconfirmed. Check anything important with a qualified technician.</li>
      </ul>

      <h2>No warranty</h2>
      <p>OpenDiag is provided as is, without warranty of any kind. To the extent the law allows, its authors and contributors are not liable for loss or damage from using it.</p>

      <h2>Accounts</h2>
      <ul>
        <li>Use your own email address and keep your password to yourself.</li>
        <li>Register only cars you own or have permission to register.</li>
        <li>Do not attack or overload the service, or try to reach other people's data.</li>
        <li>You can delete your account at any time. The service may change, pause or end, and accounts that break these terms may be removed.</li>
      </ul>

      <h2>Not affiliated, no proprietary material</h2>
      <p>OpenDiag is not affiliated with or endorsed by BMW, Mercedes-Benz, Toyota, Lexus or any other carmaker or affiliated company. Their names are used only to say which cars are meant, and all brand names belong to their owners.</p>
      <p>OpenDiag uses no proprietary material from any carmaker or affiliate: no factory software, data files, keys or decompiled code. It is written from public standards and open sources. You use it at your own risk.</p>

      <h2>Contact and changes</h2>
      <p>Questions: <a href={ISSUES}>open an issue on GitHub</a>. If these terms change, the date at the top changes too. See also the <a href="/privacy/">privacy policy</a>.</p>
    </>
  );
}
