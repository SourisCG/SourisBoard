import type { ReactNode } from "react";
import { cx } from "@/shared/lib/cx";
import styles from "@/features/drive/components/DriveCards.module.css";

export interface DriveCardProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function DriveCard({
  title,
  description,
  icon,
  action,
  children,
  className,
}: DriveCardProps) {
  return (
    <section className={cx(styles.card, className)}>
      <header className={styles.cardHeader}>
        {icon ? (
          <span className={styles.cardIcon} aria-hidden="true">
            {icon}
          </span>
        ) : null}
        <div className={styles.cardHeading}>
          <h2 className={styles.cardTitle}>{title}</h2>
          {description ? <p className={styles.cardDescription}>{description}</p> : null}
        </div>
        {action ? <div className={styles.cardAction}>{action}</div> : null}
      </header>
      {children}
    </section>
  );
}
