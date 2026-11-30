interface StageDescriptionInput {
  projectName: string;
  projectDescription: string;
  stageName: string;
  stageDescription: string;
}

/** Mantém a etapa visível mesmo quando a descrição do projeto é longa. */
export function projectStageDescription(input: StageDescriptionInput): string {
  const subject = (input.stageDescription.trim()
    || input.projectDescription.trim()
    || input.projectName.trim()).replace(/\s+/g, ' ');
  const stage = input.stageName.trim().replace(/\s+/g, ' ');
  if (!stage || subject.toLocaleLowerCase('pt-BR') === stage.toLocaleLowerCase('pt-BR')) {
    return subject.slice(0, 250);
  }
  const suffix = ` — ${stage}`;
  return `${subject.slice(0, 250 - suffix.length).trimEnd()}${suffix}`;
}
