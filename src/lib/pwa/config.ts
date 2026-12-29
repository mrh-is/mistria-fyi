/** Shared with SvelteKit configuration so worker bypass paths follow app-directory changes. */
const APP_DIRECTORY = "_app";
const VERSION_METADATA_PATH = `${APP_DIRECTORY}/version.json`;
/** Content-addressed build output: a file here never changes, so any version's cached copy is valid. */
const IMMUTABLE_DIRECTORY = `${APP_DIRECTORY}/immutable`;

export { APP_DIRECTORY, IMMUTABLE_DIRECTORY, VERSION_METADATA_PATH };
