// Presentation boundaries only: never change the stored transcript or caption blocks.
export const splitTranscriptParagraphs = (text: string): string[] => {
  const sentences = text.trim().match(/[\s\S]+?(?:[.!?。！？]+[”’"']*(?=\s|$)|$)/gu) ?? [];
  const paragraphs: string[] = [];
  let current: string[] = [];
  let words = 0;
  const flush = () => {
    if (current.length) paragraphs.push(current.join(' '));
    current = [];
    words = 0;
  };
  for (const sentence of sentences) {
    const tokens = sentence.trim().split(/\s+/u);
    // Recognition sometimes supplies no punctuation for minutes at a time.
    while (tokens.length > 60) {
      flush();
      paragraphs.push(tokens.splice(0, 60).join(' '));
    }
    if (words + tokens.length > 90) flush();
    if (tokens.length) {
      current.push(tokens.join(' '));
      words += tokens.length;
    }
    if (current.length === 3) flush();
  }
  flush();
  return paragraphs;
};

export const transcriptTranslationKey = (turnId: number, paragraph?: number): string =>
  paragraph === undefined ? String(turnId) : `${turnId}:${paragraph}`;
