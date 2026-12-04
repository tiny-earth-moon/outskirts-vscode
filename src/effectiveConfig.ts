import { printConfig } from "./configRunner";
import { ConfigValues, parseConfigText } from "./configValues";
import { configArgument, readScanConfig } from "./resultsRedirect";

export type EffectiveConfig = { values: ConfigValues | undefined } | { error: Error };

export async function readEffectiveConfig(
  executable: string,
  cwd: string,
  extra: readonly string[],
  version: string | undefined,
  log: (line: string) => void,
): Promise<EffectiveConfig> {
  const printed = await printConfig(executable, cwd, version, configArgument(extra));
  if (printed.state === "printed") {
    return { values: printed.values };
  }
  if (printed.state === "failed") {
    log(`outskirts config print failed, reading the configuration file instead: ${printed.message}`);
  }
  try {
    const text = await readScanConfig(cwd, extra);
    return { values: text === undefined ? undefined : parseConfigText(text) };
  } catch (error) {
    return { error: error instanceof Error ? error : new Error(String(error)) };
  }
}
