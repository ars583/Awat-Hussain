import React from 'react';
import { History, Receipt } from 'lucide-react';
import { ActionLogItem, CheckoutOrder } from '../../types/ztune';

interface ActivityRailProps {
  logs: ActionLogItem[];
  orders: CheckoutOrder[];
}

export const ActivityRail: React.FC<ActivityRailProps> = ({ logs, orders }) => {
  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
      {/* Action Log */}
      <section className="lg:col-span-2 bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-500" />
            <h2 className="text-[14px] font-semibold text-slate-900">
              Session &amp; Change Log
            </h2>
          </div>
          <span className="text-[12px] font-mono tabular-nums text-slate-500">
            {logs.length} entries
          </span>
        </div>

        <div className="divide-y divide-slate-100 max-h-[480px] overflow-y-auto ztune-scroll-light">
          {logs.length === 0 ? (
            <div className="py-12 px-6 text-center text-[13px] text-slate-500">
              No actions recorded yet. Every file import, calibration change, DTC edit, and checksum fix will appear here.
            </div>
          ) : (
            logs.map((entry) => (
              <div
                key={entry.id}
                className="px-5 py-3 flex items-start justify-between gap-4 hover:bg-slate-50 transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-[13px] text-slate-800 leading-snug">
                    {entry.message}
                  </div>
                  <div className="text-[11px] font-mono text-slate-400 mt-0.5 uppercase">
                    {entry.category}
                  </div>
                </div>
                <span className="text-[11.5px] font-mono tabular-nums text-slate-400 shrink-0">
                  {entry.timeLabel}
                </span>
              </div>
            ))
          )}
        </div>
      </section>

      {/* Export / Order History */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Receipt className="w-4 h-4 text-slate-500" />
            <h2 className="text-[14px] font-semibold text-slate-900">
              Export History
            </h2>
          </div>
          <span className="text-[12px] font-mono tabular-nums text-slate-500">
            {orders.length}
          </span>
        </div>

        <div className="divide-y divide-slate-100 max-h-[480px] overflow-y-auto ztune-scroll-light">
          {orders.length === 0 ? (
            <div className="py-12 px-6 text-center text-[13px] text-slate-500">
              No exported files yet.
            </div>
          ) : (
            orders.map((order) => (
              <div key={order.id} className="px-5 py-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-semibold text-slate-900 truncate">
                    {order.ecuId}
                  </span>
                  <span className="text-[11.5px] font-mono tabular-nums text-slate-500 shrink-0">
                    {order.tokenCost} cr
                  </span>
                </div>
                <div className="text-[12px] text-slate-600 mt-0.5 truncate">
                  {order.summary}
                </div>
                <div className="text-[11px] font-mono text-slate-400 mt-1 truncate">
                  {order.fileName}
                </div>
              </div>
            ))
          )}
        </div>
      </section>
    </div>
  );
};
