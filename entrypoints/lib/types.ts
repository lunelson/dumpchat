export const RECIPE_SCHEMA_VERSION = 6;

export type TurnRole = "user" | "assistant";

export type ButtonSignature =
  | { tag: string; depth: number; cue: string }
  | { tagPath: string; barUpLevels: number; slotIndex: number; iconOnly: boolean };

export type Recipe = {
  version: number;
  origin: string;
  fingerprint: string;
  lastUsedAt: string;
  rootSelector: string;
  userButton: ButtonSignature;
  assistantButton: ButtonSignature;
  /** Role of the first matched turn in DOM order when user and assistant share a tagPath */
  firstRole: TurnRole;
};

export type ResolvedTurn = {
  index: number;
  role: TurnRole;
  copyButtonEl: HTMLElement;
};

export type ValidationStats = {
  totalTurns: number;
  userTurns: number;
  assistantTurns: number;
};

export type ValidationResult = {
  valid: boolean;
  errors: string[];
  warnings: string[];
  turns: ResolvedTurn[];
  stats: ValidationStats;
};

export type ValidationSummary = Omit<ValidationResult, "turns">;

export type PageProbe = {
  origin: string;
  fingerprint: string;
};

export type ExtractedTurn = {
  role: TurnRole;
  content: string;
};

export type ExportResult = {
  title: string;
  filename: string;
  markdown: string;
  turns: ExtractedTurn[];
  warnings: string[];
};

export type ExportSummary = Pick<ExportResult, "filename" | "warnings"> & { copiedTurns: number };

export type DebugSnapshot = {
  probe: PageProbe;
  matchedTurns: Array<{
    index: number;
    role: TurnRole;
    tagPath: string;
    ariaLabel: string;
    dataTestId: string;
    text: string;
  }>;
  allVisibleButtonPaths: Array<{
    tagPath: string;
    count: number;
    sampleAriaLabels: string[];
    sampleTestIds: string[];
  }>;
};

export type DumpChatPageAgent = {
  probe(): PageProbe;
  validate(recipe: Recipe): ValidationSummary;
  exportAndDownload(recipe: Recipe): Promise<ExportSummary>;
  startLearner(nonce: string): void;
  debug(recipe: Recipe | null): DebugSnapshot;
};

export const PICKER_MESSAGE_SOURCE = "dumpchat-picker";
export const SAVE_RECIPE_MESSAGE_TYPE = "SAVE_RECIPE";

export type PickerWindowMessage = {
  source: typeof PICKER_MESSAGE_SOURCE;
  type: typeof SAVE_RECIPE_MESSAGE_TYPE;
  nonce: string;
  recipe: Recipe;
};

export type SaveRecipeRuntimeMessage = {
  type: typeof SAVE_RECIPE_MESSAGE_TYPE;
  recipe: Recipe;
};
