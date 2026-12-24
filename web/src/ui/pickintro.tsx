/** What the student reads before Google's file picker opens: why Google asks, and the one thing to do there. */
export function pickerIntro(n: number, keys: string) {
  return <>
    <p>Your teachers posted {n === 1 ? 'this file' : 'these files'} in Classroom. Google keeps PDF and Word files in Drive private, so Inklein can read one only after you choose it. Inklein only reads them, and only the ones you choose.</p>
    <p><b>In Google's window:</b> {n === 1 ? <>click the file, then press <b>Select</b>.</> : <>press <kbd>{keys}</kbd> to select all {n}, then press <b>Select</b>.</>}</p>
  </>;
}
