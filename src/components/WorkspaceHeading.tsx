import type { ReactNode } from "react";

export function WorkspaceHeading({ chapter, title, description, icon, actions }: {
  chapter: string;
  title: string;
  description?: string;
  icon?: ReactNode;
  actions?: ReactNode;
}) {
  return <header className="workspace-heading">
    {icon && <div className="workspace-heading-icon" aria-hidden="true">{icon}</div>}
    <div className="min-w-0 flex-1">
      <p className="workspace-kicker">{chapter}</p>
      <h1>{title}</h1>
      {description && <p className="workspace-description">{description}</p>}
    </div>
    {actions && <div className="workspace-actions">{actions}</div>}
  </header>;
}
