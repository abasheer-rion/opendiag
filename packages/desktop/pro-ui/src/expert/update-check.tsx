import { useState } from "react";
import { Badge, Button } from "@opendiag/ui";
import type { ProApi, UpdateReply } from "../bridge.ts";
import { UPDATE_PRIVACY, updateLook } from "./update-view.ts";

/** About and updates. Manual only: nothing is asked of the network until the button is pressed. */
export function UpdateCheck({ api, onError }: { api: ProApi; onError: (e: unknown) => void }) {
  const [reply, setReply] = useState<UpdateReply>();
  const [busy, setBusy] = useState(false);
  const look = updateLook(reply);
  const check = async () => {
    setBusy(true);
    try {
      setReply(await api.updateCheck());
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  };
  const open = async () => {
    try {
      const r = await api.updateOpen();
      if (!r.opened) setReply({ state: "blocked", message: r.message });
    } catch (e) {
      onError(e);
    }
  };
  return (
    <div className="pro-update">
      <p className="pro-muted">{UPDATE_PRIVACY}</p>
      <div className="pro-row">
        <Button variant="secondary" icon="refresh" loading={busy} onClick={() => void check()}>Check for updates</Button>
        {look && <Badge tone={look.tone}>{look.title}</Badge>}
        {look?.canOpen && <Button variant="primary" icon="external" onClick={() => void open()}>Open the download page</Button>}
      </div>
      {look && look.detail && (
        <p className="pro-update-detail" role="status">
          {look.detail}
        </p>
      )}
    </div>
  );
}
