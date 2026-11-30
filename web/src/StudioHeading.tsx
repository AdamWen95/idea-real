import type { Project } from "../../shared/schema.js";
export function StudioHeading({
  project,
  dirty,
  cueDirty,
  editingLocked,
  busy,
  active,
  onTitle,
  onSave,
  onApprove,
  onExport,
}: {
  project: Project;
  dirty: boolean;
  cueDirty: boolean;
  editingLocked: boolean;
  busy: boolean;
  active: boolean;
  onTitle: (title: string) => void;
  onSave: () => void;
  onApprove: () => void;
  onExport: () => void;
}) {
  return (
    <div className="studio-heading">
      <div>
        <input
          disabled={editingLocked || cueDirty}
          aria-label="项目名称"
          className="project-title-input"
          maxLength={100}
          value={project.title}
          onChange={(e) => onTitle(e.target.value)}
        />
        <p>
          {project.example ? "离线示例 · 预先编写的内容" : "个人知识视频"}{" "}
          <span>·</span> v{project.revision} <span>·</span>{" "}
          {cueDirty
            ? "逐句旁白或动作有未保存修改"
            : dirty
              ? "有未保存修改"
              : project.approved
                ? "分镜已确认"
                : "分镜待确认"}
        </p>
      </div>
      <div className="toolbar">
        <button disabled={busy || !dirty || cueDirty} onClick={onSave}>
          保存
        </button>
        <button disabled={busy || active || cueDirty} onClick={onApprove}>
          确认分镜
        </button>
        <button
          className="primary"
          disabled={busy || active || dirty || cueDirty || !project.approved}
          onClick={onExport}
        >
          导出影片 ↗
        </button>
      </div>
    </div>
  );
}
