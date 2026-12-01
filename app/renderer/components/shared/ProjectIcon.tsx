import { ProjectIconView } from "@shigomori/ui/views/shared/ProjectIconView.tsx";
import { useProjectIcon } from "@/hooks/projects/useProjectIcon";

export function ProjectIcon({
  projectId,
  name,
  deviceId,
  className,
}: {
  projectId: string;
  name: string;
  deviceId?: string;
  className?: string;
}) {
  return (
    <ProjectIconView
      src={useProjectIcon(projectId, deviceId)}
      name={name}
      className={className}
    />
  );
}
