// Buttons. One primary per view; everything else is quiet. A button with `href` renders a link.
// The look is the Parity button: 10px corners, 550 weight, a small press scale (see ui.css).
import type { ComponentPropsWithoutRef, ReactNode, Ref } from "react";
import { Icon } from "./icons";
import { Vx } from "./vars";

/** One set, from the Parity buttons. primary (alias cta) is the amber fill, secondary (aliases ghost, outline) the edged one, tertiary (alias quiet) plain text, link underlined text, danger the red edged one. */
export type ButtonVariant = "primary" | "secondary" | "tertiary" | "outline" | "danger" | "cta" | "ghost" | "link" | "quiet";
export type ButtonSize = "sm" | "md" | "lg";

interface Own {
  variant?: ButtonVariant; size?: ButtonSize; icon?: string; iconRight?: string; full?: boolean; loading?: boolean;
  className?: string; children?: ReactNode; href?: string; onClick?: () => void; type?: "button" | "submit"; target?: string; download?: string; rel?: string; ref?: Ref<HTMLButtonElement & HTMLAnchorElement>;
}
/** Everything else a button or a link takes (aria-*, data-*, id, title, disabled, target, download, onFocus, ...). */
export type ButtonProps = Own & Omit<ComponentPropsWithoutRef<"button">, keyof Own | "style">;

export function Button({ variant = "secondary", size = "md", icon, iconRight, full, loading, className = "", children, href, onClick, disabled, type = "button", ...rest }: ButtonProps) {
  const cls = `ui-btn ui-btn-${variant} ui-btn-${size} ${full ? "ui-btn-full" : ""} ${loading ? "is-loading" : ""} ${className}`.replace(/\s+/g, " ").trim();
  const px = size === "sm" ? 14 : 16;
  const inner = (
    <>
      {loading ? <span className="ui-spinner" aria-hidden /> : icon && <Icon name={icon} size={px} />}
      {children && <span>{children}</span>}
      {iconRight && <Icon name={iconRight} size={px} />}
    </>
  );
  if (href) return <a className={cls} href={href} {...(rest as object)} aria-disabled={disabled || undefined} aria-busy={loading || undefined}>{inner}</a>;
  return <button type={type} className={cls} onClick={onClick} disabled={disabled || loading} aria-busy={loading || undefined} {...rest}>{inner}</button>;
}

/** A round icon-only button. Always needs a label. */
export function IconButton({ icon, label, onClick, href, active, size = 32, variant = "soft" }:
  { icon: string; label: string; onClick?: () => void; href?: string; active?: boolean; size?: number; variant?: "soft" | "plain" }) {
  const cls = `ui-iconbtn ui-iconbtn-${variant} ${active ? "on" : ""}`.trim();
  const vars = { "--ui-size": `${size}px` };
  const i = <Icon name={icon} size={Math.round(size * 0.44)} />;
  return href
    ? <Vx as="a" vars={vars} className={cls} href={href} aria-label={label} title={label}>{i}</Vx>
    : <Vx as="button" vars={vars} className={cls} type="button" onClick={onClick} aria-label={label} title={label} aria-pressed={active}>{i}</Vx>;
}

export function ButtonGroup({ children }: { children: ReactNode }) {
  return <div className="ui-btn-group">{children}</div>;
}
