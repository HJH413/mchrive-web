export function captureSnapshot(db){
  const tables=db.selectValues("SELECT name FROM sqlite_master WHERE type='table'");
  const last=tables.includes('last_minimap')?db.selectObject('SELECT seen,x,y,w,h FROM last_minimap WHERE id=1'):null;
  const identity=tables.includes('capture_identity')?db.selectValue('SELECT document FROM capture_identity WHERE id=1'):null;
  return {last:last??null,identity:identity?JSON.parse(identity):null};
}
