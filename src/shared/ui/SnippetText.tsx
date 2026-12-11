import styles from "@/shared/ui/SnippetText.module.css";

export interface SnippetTextProps {
  text: string;
}

const MARK_OPEN = /^<mark>$/i;
const MARK_CLOSE = /^<\/mark>$/i;

export function SnippetText({ text }: SnippetTextProps) {
  const parts = text.split(/(<mark>|<\/mark>)/i);
  let highlighted = false;

  return (
    <span>
      {parts.map((part, index) => {
        if (MARK_OPEN.test(part)) {
          highlighted = true;
          return null;
        }
        if (MARK_CLOSE.test(part)) {
          highlighted = false;
          return null;
        }
        if (part.length === 0) {
          return null;
        }
        return highlighted ? (
          <mark key={`${index}-mark`} className={styles.mark}>
            {part}
          </mark>
        ) : (
          <span key={`${index}-text`}>{part}</span>
        );
      })}
    </span>
  );
}
