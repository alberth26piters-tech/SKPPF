import { ReactNode } from 'react';

interface ModulePlaceholderProps {
  title: string;
  moduleName: string;
  icon: ReactNode;
}

export function ModulePlaceholder({ title, moduleName, icon }: ModulePlaceholderProps) {
  return (
    <div className="flex flex-col h-full">
      <div className="px-6 py-4 border-b border-slate-200">
        <h2 className="text-lg font-bold text-slate-900 tracking-tight">{title}</h2>
      </div>

      <div className="flex-1 flex items-center justify-center p-8">
        <div className="max-w-md w-full text-center py-12 px-6 border border-dashed border-slate-300 rounded-lg bg-slate-50/70">
          <div className="mx-auto w-12 h-12 rounded-lg bg-white border border-slate-200 flex items-center justify-center text-slate-600 mb-4">
            {icon}
          </div>
          <h3 className="text-base font-semibold text-slate-900 mb-1.5">{title}</h3>
          <p className="text-sm text-slate-600 leading-relaxed">
            Area kerja siap diisi modul {moduleName}
          </p>
        </div>
      </div>
    </div>
  );
}
