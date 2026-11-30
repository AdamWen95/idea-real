import { SceneSchema, type Project } from "../../shared/schema.js";
export function SceneActions({
  project,
  selected,
  editingLocked,
  dirty,
  update,
  setSelected,
  onReload,
}: {
  project: Project;
  selected: number;
  editingLocked: boolean;
  dirty: boolean;
  update: (p: Project) => void;
  setSelected: (n: number) => void;
  onReload: () => void;
}) {
  const reorder = (direction: number) => {
    const target = selected + direction;
    if (target < 0 || target >= project.scenes.length) return;
    const scenes = [...project.scenes];
    [scenes[selected], scenes[target]] = [scenes[target], scenes[selected]];
    update({ ...project, scenes });
    setSelected(target);
  };
  return (
    <fieldset disabled={editingLocked} className="scene-actions">
      <button disabled={selected === 0} onClick={() => reorder(-1)}>
        ← 前移
      </button>
      <button
        disabled={selected === project.scenes.length - 1}
        onClick={() => reorder(1)}
      >
        后移 →
      </button>
      <button
        disabled={project.scenes.length >= 24}
        onClick={() => {
          const scenes = [
            ...project.scenes,
            SceneSchema.parse({
              id: crypto.randomUUID(),
              kind: "points",
              title: "新的知识点",
            }),
          ];
          update({ ...project, scenes });
          setSelected(scenes.length - 1);
        }}
      >
        ＋ 添加分镜
      </button>
      <button
        className="danger-link"
        disabled={project.scenes.length === 1}
        onClick={() => {
          if (!confirm("删除当前分镜？保存前可以通过重新加载撤销。")) return;
          update({
            ...project,
            scenes: project.scenes.filter((_, i) => i !== selected),
          });
          setSelected(Math.max(0, selected - 1));
        }}
      >
        删除
      </button>
      <button
        onClick={() => {
          if (dirty && !confirm("放弃未保存修改并重新加载？")) return;
          onReload();
        }}
      >
        重新加载
      </button>
    </fieldset>
  );
}
