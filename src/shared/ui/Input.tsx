import type { InputHTMLAttributes } from "react";
import { useId } from "react";
import { cx } from "@/shared/lib/cx";
import styles from "@/shared/ui/Input.module.css";

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  hint?: string;
}

export function Input({ label, hint, className, id, ...rest }: InputProps) {
  const generatedId = useId();
  const inputId = id ?? rest.name ?? generatedId;
  const hintId = hint ? `${inputId}-hint` : undefined;

  return (
    <div className={styles.wrapper}>
      {label ? (
        <label className={styles.label} htmlFor={inputId}>
          {label}
        </label>
      ) : null}
      <input
        id={inputId}
        className={cx(styles.input, className)}
        aria-describedby={hintId}
        {...rest}
      />
      {hint ? (
        <span id={hintId} className={styles.hint}>
          {hint}
        </span>
      ) : null}
    </div>
  );
}
