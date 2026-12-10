export function readPrompt(
  source: string,
  text: string,
): { id: string; version: string; status: string; source: string; instructions: string };
export function buildPromptsModule(root?: string): string;
