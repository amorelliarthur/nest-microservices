export interface CitableSource {
  sourceId: string;
  document: string;
  section: string;
}

export interface Citation {
  id: number;
  document: string;
  section: string;
}

export interface ResolvedAnswer {
  answer: string;
  citations: Citation[];
  unknownSourceIds: string[];
}

export const toSourceId = (documentId: string, section: string): string => {
  const slug = section
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '') // remove acentos
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `${documentId}#${slug}`;
};

// Fontes que as tools realmente devolveram nesta pergunta: só elas podem ser citadas
export class SourceCollector {
  private readonly sources = new Map<string, CitableSource>();

  add(source: CitableSource): void {
    this.sources.set(source.sourceId, source);
  }

  get(sourceId: string): CitableSource | undefined {
    return this.sources.get(sourceId);
  }
}

const CITATION_MARKER = /(\s?)\[([a-z0-9-]+#[a-z0-9-]+)\]/g;

// O fim do texto que ainda pode virar uma citação: um "[" sem fechamento com o formato
// de um sourceId (e o espaço antes dele, que some junto se a fonte for inventada),
// ou um espaço no fim, que pode ser o espaço antes da próxima citação
const POSSIBLE_MARKER_TAIL = /\s?\[[a-z0-9-]*(?:#[a-z0-9-]*)?$|\s$/;

// Troca as citações pelo número de cada fonte conforme o texto chega em pedaços.
// Uma citação pode vir dividida entre dois pedaços: o trecho que ainda pode ser
// uma citação fica guardado até se completar, e nunca aparece cru para o cliente
export class CitationStream {
  private pending = '';
  private readonly citations: Citation[] = [];
  private readonly numbers = new Map<string, number>();
  private readonly unknownSourceIds: string[] = [];

  constructor(private readonly collector: SourceCollector) {}

  push(chunk: string): string {
    this.pending += chunk;
    const tail = POSSIBLE_MARKER_TAIL.exec(this.pending);
    const cut = tail ? tail.index : this.pending.length;
    const ready = this.pending.slice(0, cut);
    this.pending = this.pending.slice(cut);
    return this.resolve(ready);
  }

  // Fim do texto: o que estava guardado não era citação completa e sai como está
  flush(): string {
    const rest = this.resolve(this.pending);
    this.pending = '';
    return rest;
  }

  result(): Omit<ResolvedAnswer, 'answer'> {
    return {
      citations: [...this.citations],
      unknownSourceIds: [...this.unknownSourceIds],
    };
  }

  private resolve(text: string): string {
    return text.replace(
      CITATION_MARKER,
      (_marker, space: string, sourceId: string) => {
        const source = this.collector.get(sourceId);
        // Citação de uma fonte que a busca não devolveu: removida, nunca exibida
        if (!source) {
          this.unknownSourceIds.push(sourceId);
          return '';
        }

        let number = this.numbers.get(sourceId);
        if (number === undefined) {
          number = this.citations.length + 1;
          this.numbers.set(sourceId, number);
          this.citations.push({
            id: number,
            document: source.document,
            section: source.section,
          });
        }
        return `${space}[${number}]`;
      },
    );
  }
}

export const resolveCitations = (
  answer: string,
  collector: SourceCollector,
): ResolvedAnswer => {
  const stream = new CitationStream(collector);
  const resolved = stream.push(answer) + stream.flush();
  return { answer: resolved, ...stream.result() };
};
