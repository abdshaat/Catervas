import { useEffect, useState } from "react";
import type { PhoneJob } from "@catervas/remote";
import { ActivityIndicator, Switch, View } from "react-native";
import { phone } from "../src/app";
import { Cato } from "../src/drawings";
import { Older, useOlder } from "../src/Older";
import { usePart } from "../src/phone";
import { Away, Place, useAway } from "../src/screen";
import { useSpaces } from "../src/space";
import { useColours } from "../src/theme";
import { tick } from "../src/touch";
import { Button, Calm, StateMark, Words } from "../src/ui";
import { ago, jobRunState, whenWords } from "../src/words";

/** The jobs of the workspace: when each wakes up, how its last run ended, and its switch. */
export default function Schedule() {
  const away = useAway();
  const older = useOlder();
  const { space } = useSpaces();
  const group = space?.id ?? "";
  const jobs = usePart(phone, (state) => state.jobs[group]);
  useEffect(() => {
    if (group && !older) void phone.readJobs(group);
  }, [group, older]);
  // The next to wake up is first. Those that are switched off come last.
  const sorted = [...(jobs ?? [])].sort((a, b) => Number(b.on) - Number(a.on) || (a.nextWake ?? Infinity) - (b.nextWake ?? Infinity) || a.name.localeCompare(b.name));
  return (
    <Place title="Schedule" below={space?.name}>
      {away ? <Away {...away} /> : older ? <Older what="Schedule" /> : !jobs ? <ActivityIndicator accessibilityLabel="Loading" style={{ marginTop: 32 }} /> : null}
      {!away && sorted.map((job) => <Job key={job.id} job={job} group={group} />)}
      {!away && jobs?.length === 0 && <Calm drawing={<Cato size={52} />} title="No jobs yet" words="Tell an agent what must happen and when. The job then shows here." />}
    </Place>
  );
}

function Job({ job, group }: { job: PhoneJob; group: string }) {
  const colours = useColours();
  const online = usePart(phone, (state) => state.link === "online");
  const [busy, setBusy] = useState(false);
  // The switch follows the finger at once, and the computer's answer decides.
  const [wanted, setWanted] = useState<boolean | null>(null);
  const on = wanted ?? job.on;
  const last = jobRunState(job.lastRun.result);
  const runs = job.lastRun.result === "running" || job.lastRun.result === "waiting-for-you";
  return (
    <View style={{ marginHorizontal: 16, marginBottom: 12, padding: 16, paddingBottom: 8, borderRadius: 16, borderCurve: "continuous", borderWidth: 1, borderColor: colours.line, backgroundColor: colours.raised }}>
      <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Words bold>{job.name}</Words>
          <Words size={14} tone="ink3">
            {job.scheduleWords.charAt(0).toUpperCase() + job.scheduleWords.slice(1)}
          </Words>
        </View>
        <Switch
          accessibilityLabel={`${job.name} is on`}
          value={on}
          disabled={!online || (!job.ready && !job.on) || wanted !== null}
          trackColor={{ true: colours.ready, false: colours.lineStrong }}
          thumbColor="#FFFFFF"
          onValueChange={(next) => {
            tick();
            setWanted(next);
            void phone.switchJob(group, job.id, next).finally(() => setWanted(null));
          }}
        />
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, minHeight: 48, marginTop: 4 }}>
        <View style={{ flex: 1 }}>
          {last ? <StateMark words={`${last.words}${job.lastRun.at ? `, ${ago(job.lastRun.at, Date.now())}` : ""}`} tone={last.tone} /> : on && job.nextWake ? <Words size={14} tone="ink3">{`Next: ${whenWords(job.nextWake, Date.now())}`}</Words> : <Words size={14} tone="ink3">{job.ready ? "Not run yet" : "Complete it on your computer"}</Words>}
        </View>
        {job.ready && !runs && (
          <Button
            kind="quiet"
            icon="play"
            busy={busy}
            disabled={!online}
            onPress={() => {
              setBusy(true);
              void phone.runJob(group, job.id).finally(() => setBusy(false));
            }}
            style={{ paddingHorizontal: 10, marginRight: -8 }}
          >
            Run now
          </Button>
        )}
      </View>
    </View>
  );
}
