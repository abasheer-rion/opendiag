import { Grid, Icon, Panel } from "@opendiag/ui";
import { FEATURES, type TileId } from "../data/content.ts";
import { Block } from "./Block.tsx";
import { Info } from "./Info.tsx";

const ICON: Record<TileId, string> = {
  faults: "alert",
  live: "gauge",
  report: "report",
  modules: "module",
  vehicle: "car",
  backups: "backup",
  readiness: "checkCircle",
  link: "wifi",
};

export function Features() {
  return (
    <Block id="features" title="What it does">
      <Grid cols={4}>
        {FEATURES.map((f) => (
          <div key={f.id} className="rv">
            <Panel>
              <div className="tile-top">
                <span className={`tile-ico t-${f.id}`} aria-hidden="true">
                  <Icon name={ICON[f.id]} size={20} />
                </span>
                <Info label={f.title}>{f.info}</Info>
              </div>
              <h3 className="tile-label">{f.title}</h3>
            </Panel>
          </div>
        ))}
      </Grid>
    </Block>
  );
}
