import { Icon } from "@opendiag/ui";

/** The signed-in reader's circle. Accounts have no pictures, so it shows the first letter of the email. */
export function AccountButton({ email }: { email: string }) {
  return (
    <a className="acct" href="/coder/#account" aria-label={email ? `Account, ${email}` : "Account"} title="Account">
      <span aria-hidden>{email ? email.charAt(0).toUpperCase() : <Icon name="user" size={16} />}</span>
    </a>
  );
}
