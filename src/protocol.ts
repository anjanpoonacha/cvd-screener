export interface TVMessage {
  m: string;
  p: unknown[];
}

export type ParsedFrame =
  | { type: "heartbeat"; raw: string }
  | { type: "session"; data: Record<string, unknown> }
  | { type: "message"; data: TVMessage };

export function encodeFrame(msg: object): string {
  const json = JSON.stringify(msg);
  return `~m~${json.length}~m~${json}`;
}

export function parseFrame(raw: string): ParsedFrame[] {
  const results: ParsedFrame[] = [];
  const parts = raw.split(/~m~\d+~m~/).filter(Boolean);

  for (const part of parts) {
    if (part.startsWith("~h~")) {
      results.push({ type: "heartbeat", raw: `~m~${part.length}~m~${part}` });
      continue;
    }
    try {
      const parsed = JSON.parse(part);
      if (parsed.session_id) {
        results.push({ type: "session", data: parsed });
      } else if (parsed.m && parsed.p) {
        results.push({ type: "message", data: parsed as TVMessage });
      }
    } catch {}
  }
  return results;
}

export function genSessionId(prefix: string): string {
  return prefix + Math.random().toString(36).slice(2, 14);
}

export const msgSetAuth = (token: string) =>
  ({ m: "set_auth_token", p: [token] });

export const msgCreateChartSession = (sid: string) =>
  ({ m: "chart_create_session", p: [sid, ""] });

export const msgResolveSymbol = (cs: string, rid: string, symbol: string) =>
  ({ m: "resolve_symbol", p: [cs, rid, "=" + JSON.stringify({ symbol, adjustment: "splits" })] });

export const msgCreateSeries = (cs: string, sid: string, tid: string, rid: string, tf: string, count: number) =>
  ({ m: "create_series", p: [cs, sid, tid, rid, tf, count, ""] });

export const msgModifySeries = (cs: string, sid: string, tid: string, rid: string, tf: string) =>
  ({ m: "modify_series", p: [cs, sid, tid, rid, tf, ""] });

export const msgCreateStudy = (cs: string, studyId: string, seriesId: string, type: string, inputs: Record<string, unknown>) =>
  ({ m: "create_study", p: [cs, studyId, "st1", seriesId, type, inputs] });

export const msgRemoveStudy = (cs: string, studyId: string) =>
  ({ m: "remove_study", p: [cs, studyId] });
