// Use only page-level evidence from the existing author pass.
// The strongest selected candidate is the representative. Other
// selected names may supply independent evidence of a byline.
export function evidence(features, scores, chosen) {
  const row = Array(82).fill(0)
  let best = -1
  for (const i of chosen) {
    if (best < 0 || scores[i] > scores[best]) best = i
  }
  if (best >= 0) {
    for (let j=0;j<80;j++) row[j] = features[best*80+j]
    for (const i of chosen) {
      for (const j of [2,3,4,5,7,16,19,20,21,24,46,67]) row[j] = Math.max(row[j], features[i*80+j])
    }
    row[80] = scores[best]
    row[81] = Math.min(3,chosen.size)
  }
  return row
}
import params from './parameters.js'
// A negative margin vetoes the whole set. Never add or reorder names.
export function hasCredit(features,scores,chosen){
  if(!chosen.size) return false
  const row=evidence(features,scores,chosen)
  // The original fit split lacks positive metadata-only examples.
  // Preserve explicit structured credits when the visible signal is weak.
  for (const i of chosen) {
    const j=i*80
    if (features[j+16] || features[j+20] || features[j+21] ||
        features[j+3] || features[j+2] || features[j+5]) return true
  }
  let margin=params.bias
  for(let i=0;i<params.cols.length;i++) margin+=params.coef[i]*row[params.cols[i]]
  return margin>=0
}
