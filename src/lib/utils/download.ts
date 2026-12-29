/** The length of `YYYY-MM-DD`. */
const ISO_DATE_LENGTH = 10;

/** Saves `json` as a dated `.json` file named after `prefix`. */
const downloadJson = (json: string, prefix: string): void => {
  const blob = new Blob([json], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${prefix}-${new Date().toISOString().slice(0, ISO_DATE_LENGTH)}.json`;
  link.click();
  URL.revokeObjectURL(url);
};

/** The file name prefix of a progress backup. */
const BACKUP_FILE_PREFIX = "mistria-field-guide-backup";

export { BACKUP_FILE_PREFIX, downloadJson };
