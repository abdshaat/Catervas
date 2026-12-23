import { Older, useOlder } from "../src/Older";
import { LOOSE } from "../src/places";
import { Away, Place, useAway } from "../src/screen";
import { Services } from "../src/Services";
import { useSpaces } from "../src/space";

/** The services that the agents of this workspace work with. */
export default function Connectors() {
  const away = useAway();
  const older = useOlder();
  const { space } = useSpaces();
  return (
    <Place title="Connectors" below={space?.name}>
      {away ? <Away {...away} /> : older ? <Older what="Connectors" /> : space && space.id !== LOOSE ? <Services key={space.id} group={space.id} /> : null}
    </Place>
  );
}
