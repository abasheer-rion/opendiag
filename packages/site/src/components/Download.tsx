import { BUILD_STEPS } from "../data/content.ts";
import { Block } from "./Block.tsx";
import { CopyBlock } from "./CopyBlock.tsx";

export function Download() {
  return (
    <Block id="get" title="Get the app">
      <div className="rv">
        <CopyBlock text={BUILD_STEPS} label="Build commands" />
        <p className="note">Mac first. Windows and mobile later.</p>
      </div>
    </Block>
  );
}
