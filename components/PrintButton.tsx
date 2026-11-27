'use client';
export function PrintButton() {
  return <button onClick={() => window.print()} className="btn">🖨 Print bill</button>;
}
