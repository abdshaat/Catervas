// Runs in each worker before each test file. Vitest numbers its workers from 1, and never gives two that run at the same
// time the same number, so the agents of two test files never get the same ports.
const windows = process.env.CATERVAS_TEST_PORTS!.split(",");
process.env.CATERVAS_PORT_BASE = windows[(Number(process.env.VITEST_POOL_ID) - 1) % windows.length];
