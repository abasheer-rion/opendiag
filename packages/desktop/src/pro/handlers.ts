import { PRO_CHANNELS, IpcRejected, isProChannel, noArgs, parseLogExport, parseLogOpen, parseLogStart, parseAssistAnswer, parseAssistStart, parseClearPlan, parseClearRun, parseCodingApply, parseCodingPlan, parseCodingUndo, parseCodingView, parseConnect, parseFaultRecord, parseFaultsArgs, parseBackupExport, parseBackupImport, parseBackupPreview, parseFindAdapters, parseHistoryCompare, parseHistoryPrune, parseHistoryReport, parseLeaveStopped, parseLogRead, parseLookFrame, parseProfile, parseProfileDrop, parseRealCar, parseRulesSave, parseSim, parseSrsRead, parseValueProbe, parseValueRead } from "./contract.ts";
import type { ProChannel } from "./contract.ts";
import { runChannel } from "./operations.ts";
import type { ProSession } from "./session.ts";
import { assistFor } from "./assist-run.ts";
import { STAGE_MESSAGE, WritesNotEnabled } from "../../../core/src/pro/index.ts";

export interface ProDispatcher {
  invoke(channel: unknown, args: unknown): Promise<unknown>;
}

/** Every call is checked against the fixed channel list and argument rules before the session sees it. */
export function createProDispatcher(s: ProSession): ProDispatcher {
  const route = async (channel: ProChannel, args: unknown): Promise<unknown> => {
      switch (channel) {
        case PRO_CHANNELS.status:
          noArgs(args, "status");
          return s.statusFresh();
        case PRO_CHANNELS.connect: {
          const a = parseConnect(args);
          return s.connect(a.adapter, a.host, a.port, a.opts);
        }
        case PRO_CHANNELS.realCar:
          return (() => { const r = parseRealCar(args); return s.setRealCar(r.on, r.fSeries); })();
        case PRO_CHANNELS.vehicle:
          noArgs(args, "vehicle");
          return s.vehicle();
        case PRO_CHANNELS.faults:
          return s.faults(parseFaultsArgs(args).target);
        case PRO_CHANNELS.checks:
          noArgs(args, "checks");
          return s.checks();
        case PRO_CHANNELS.clearPlan:
          return s.clearPlan(parseClearPlan(args));
        case PRO_CHANNELS.clearRun: {
          const a = parseClearRun(args);
          return s.clearRun(a.planId, a.reason);
        }
        case PRO_CHANNELS.codingList:
          noArgs(args, "coding-list");
          return s.codingList();
        case PRO_CHANNELS.codingPlan: {
          const a = parseCodingPlan(args);
          return s.codingPlan(a.feature, a.value, a.ack);
        }
        case PRO_CHANNELS.codingApply: {
          const a = parseCodingApply(args);
          return s.codingApply(a.proposalId, a.name, a.ack);
        }
        case PRO_CHANNELS.codingUndo: {
          const a = parseCodingUndo(args);
          return s.codingUndo(a.backupId, a.feature, a.ack);
        }
        case PRO_CHANNELS.vault:
          noArgs(args, "vault");
          return s.vaultList();
        case PRO_CHANNELS.recover:
          noArgs(args, "recover");
          return s.recover();
        case PRO_CHANNELS.cancel:
          noArgs(args, "cancel");
          return s.cancel();
        case PRO_CHANNELS.disarm:
          noArgs(args, "disarm");
          return s.disarm();
        case PRO_CHANNELS.leaveStopped:
          return s.leaveStopped(parseLeaveStopped(args));
        case PRO_CHANNELS.checkResults:
          noArgs(args, "check-results");
          return s.checklistList();
        case PRO_CHANNELS.logRead:
          return s.logRead(parseLogRead(args).since);
        case PRO_CHANNELS.linkRead:
          noArgs(args, "link-read");
          return s.linkInfo();
        case PRO_CHANNELS.findAdapters:
          return s.discover(parseFindAdapters(args).host);
        case PRO_CHANNELS.profileList:
          noArgs(args, "profile-list");
          return s.profileList();
        case PRO_CHANNELS.profileSave:
          return s.profileSave(parseProfile(args));
        case PRO_CHANNELS.profileDrop:
          return s.profileDrop(parseProfileDrop(args).name);
        case PRO_CHANNELS.scanRead:
          noArgs(args, "scan-read");
          return s.scanRead();
        case PRO_CHANNELS.faultRecord: {
          const a = parseFaultRecord(args);
          return s.faultRecord(a.target, a.code);
        }
        case PRO_CHANNELS.valueRead: {
          const a = parseValueRead(args);
          return s.valueRead(a.target, a.dids);
        }
        case PRO_CHANNELS.valueProbe: {
          const a = parseValueProbe(args);
          return s.valueProbe(a.target, a.from, a.to);
        }
        case PRO_CHANNELS.valueStop:
          noArgs(args, "value-stop");
          return s.valueStop();
        case PRO_CHANNELS.sourcesRead:
          noArgs(args, "sources-read");
          return s.sourcesRead();
        case PRO_CHANNELS.rulesRead:
          noArgs(args, "rules-read");
          return s.rulesRead();
        case PRO_CHANNELS.rulesSave:
          return s.rulesSave(parseRulesSave(args).rules);
        case PRO_CHANNELS.codingView:
          return s.codingView(parseCodingView(args).target);
        case PRO_CHANNELS.lookFrame: {
          const a = parseLookFrame(args);
          return s.lookFrame(a.target, a.frame);
        }
        case PRO_CHANNELS.srsRead:
          return s.srsRead(parseSrsRead(args));
        case PRO_CHANNELS.srsHistory:
          noArgs(args, "srs-history");
          return s.srsHistory();
        case PRO_CHANNELS.updateCheck:
          noArgs(args, "update-check");
          return s.updateCheck();
        case PRO_CHANNELS.updateOpen:
          noArgs(args, "update-open");
          return s.updateOpen();
        case PRO_CHANNELS.historyStatus:
          noArgs(args, "history-status");
          return s.historyStatus();
        case PRO_CHANNELS.historyView:
          noArgs(args, "history-view");
          return s.historyView();
        case PRO_CHANNELS.historyCompare: {
          const a = parseHistoryCompare(args);
          return s.historyCompare(a.a, a.b);
        }
        case PRO_CHANNELS.historyScan:
          noArgs(args, "history-scan");
          return s.historyScan();
        case PRO_CHANNELS.historyReport:
          return s.historyReport(parseHistoryReport(args));
        case PRO_CHANNELS.historyPrune:
          return s.historyPrune(parseHistoryPrune(args));
        case PRO_CHANNELS.backupList:
          noArgs(args, "backup-list");
          return s.backupList();
        case PRO_CHANNELS.backupNow:
          noArgs(args, "backup-now");
          return s.backupNow();
        case PRO_CHANNELS.backupExport:
          return s.backupExport(parseBackupExport(args));
        case PRO_CHANNELS.backupPreview:
          return s.backupPreview(parseBackupPreview(args));
        case PRO_CHANNELS.backupImport:
          return s.backupImport(parseBackupImport(args));
        case PRO_CHANNELS.logProfiles:
          noArgs(args, "log-profiles");
          return s.logProfiles();
        case PRO_CHANNELS.logStart:
          return s.logStart(parseLogStart(args));
        case PRO_CHANNELS.logStop:
          noArgs(args, "log-stop");
          return s.logStop();
        case PRO_CHANNELS.logLive:
          noArgs(args, "log-live");
          return s.logLive();
        case PRO_CHANNELS.logList:
          noArgs(args, "log-list");
          return s.logList();
        case PRO_CHANNELS.logOpen:
          return s.logOpen(parseLogOpen(args));
        case PRO_CHANNELS.logExport:
          return s.logExport(parseLogExport(args));
        case PRO_CHANNELS.sim:
          return s.sim(parseSim(args));
        case PRO_CHANNELS.assistStart:
          return assistFor(s).start(parseAssistStart(args));
        case PRO_CHANNELS.assistView:
          noArgs(args, "assist-view");
          return assistFor(s).view();
        case PRO_CHANNELS.assistStop:
          noArgs(args, "assist-stop");
          return assistFor(s).stop();
        case PRO_CHANNELS.assistAnswer:
          return assistFor(s).answer(parseAssistAnswer(args).choice);
      }
  };
  return {
    async invoke(channel, args) {
      if (!isProChannel(channel)) throw new IpcRejected("unknown channel");
      // Every call runs inside the protocol runner: pre-flight, watches, post-flight and clean-ups always fire.
      return runChannel(s, channel, () => route(channel, args));
    },
  };
}

export type ProReply = { ok: true; data: unknown } | { ok: false; error: string };

/** A short message back to the window, never a stack. */
export async function handleProIpc(d: ProDispatcher, channel: unknown, args: unknown): Promise<ProReply> {
  try {
    return { ok: true, data: await d.invoke(channel, args) };
  } catch (e) {
    if (e instanceof IpcRejected) return { ok: false, error: e.message };
    if (e instanceof WritesNotEnabled) return { ok: false, error: STAGE_MESSAGE };
    return { ok: false, error: e instanceof Error ? e.message : "Something went wrong." };
  }
}
