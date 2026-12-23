#!/usr/bin/env node
// Catervas 0.1.11 had Claude Code run this before each call to a connector of the person's own Claude account. It told
// connectors apart by name, and a name can move to another account. An agent that has run on since then still calls it.
// Its connectors come back when it starts again, by their fixed ids.
process.stderr.write("Catervas was updated. This connector works again after this agent starts again.\n");
process.exit(2);
