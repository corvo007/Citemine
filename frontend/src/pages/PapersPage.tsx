import { Library } from "lucide-react";

export function PapersPage() {
  return (
    <div className="flex h-full items-center justify-center bg-white">
      <div className="text-center">
        <Library size={36} className="mx-auto mb-3 text-slate-300" />
        <div className="text-sm font-medium text-slate-700">论文库</div>
        <div className="mt-1 text-xs text-slate-400">上传、筛选和详情视图会在下一块接入。</div>
      </div>
    </div>
  );
}
