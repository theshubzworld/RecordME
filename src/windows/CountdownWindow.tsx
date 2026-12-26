import React, { useEffect, useState } from 'react';

export const CountdownWindow: React.FC = () => {
  const [count, setCount] = useState<number>(Number(new URLSearchParams(location.search).get('seconds')) || 3);

  useEffect(() => {
    return window.recodme.onCountdownTick((n) => setCount(n));
  }, []);

  return (
    <div className="w-full h-full flex items-center justify-center select-none">
      <div className="w-40 h-40 rounded-full studio-glass border-2 border-ambercore-500/80 shadow-amberGlow flex flex-col items-center justify-center">
        <span className="text-7xl font-extrabold text-ambercore-400 tracking-tighter leading-none">
          {count}
        </span>
        <span className="mt-1 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400">
          Esc to cancel
        </span>
      </div>
    </div>
  );
};
