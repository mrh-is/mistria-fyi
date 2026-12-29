import type { RelayClient } from "../follow/relay-client.js";
import { createRelayClient } from "../follow/relay-client.js";

let relay: RelayClient = createRelayClient();

/** Swaps the relay client, for tests. */
const setRelayClient = (client: RelayClient): void => {
  relay = client;
};

/** The relay client sharing & following use, which the receiver reads through too. */
const relayClient = (): RelayClient => relay;

export { relayClient, setRelayClient };
