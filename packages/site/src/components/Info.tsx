import { Icon, Tooltip } from "@opendiag/ui";

/** A small "i" button. The explanation shows on hover or focus as a tooltip that grows out of the button. */
export function Info({ label, children }: { label: string; children: string }) {
  return (
    <Tooltip text={children} placement="bottom">
      <button type="button" className="info-btn" aria-label={`About ${label}`}>
        <Icon name="info" size={14} />
      </button>
    </Tooltip>
  );
}
