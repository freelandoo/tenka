import { describe, expect, it } from 'vitest';
import { projectStageDescription } from './projectStageDescription';

describe('descrição da etapa para o cliente', () => {
  it('reaproveita a descrição do projeto sem exigir texto em cada etapa', () => {
    expect(projectStageDescription({
      projectName: 'Refrigeração', projectDescription: 'Instalação do sistema de refrigeração',
      stageName: 'Etapa 2', stageDescription: '',
    })).toBe('Instalação do sistema de refrigeração — Etapa 2');
  });

  it('usa o título do projeto quando o cadastro antigo não tem descrição', () => {
    expect(projectStageDescription({
      projectName: 'Geladeira e Refrigeração', projectDescription: '',
      stageName: 'Etapa 2', stageDescription: '',
    })).toBe('Geladeira e Refrigeração — Etapa 2');
  });

  it('preserva um detalhe específico e deixa a etapa visível em textos longos', () => {
    const text = projectStageDescription({
      projectName: 'Refrigeração', projectDescription: 'Descrição geral',
      stageName: 'Etapa 2', stageDescription: 'A'.repeat(300),
    });
    expect(text.length).toBe(250);
    expect(text.endsWith(' — Etapa 2')).toBe(true);
  });
});
