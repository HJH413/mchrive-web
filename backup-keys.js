export async function keyTag(key){
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,'0')).join('');
}

export function driveRows(rows,includeKeys){
  return rows.map(({id,alias,key,lastSuccessAt})=>includeKeys&&key
    ?{id,alias,key,lastSuccessAt}
    :{id,alias,needsKey:true});
}

// Older Drive backups omit the key but retain its digest in the catalog.
// Never associate a local credential by nickname, display order or alias.
export async function matchingKey(doc,row,local){
  if(row.key||!row.needsKey)return;
  const prior=local?.rows.find(r=>r.id===row.id);
  const tag=doc.catalogs[row.id]?.keyTag;
  if(!prior?.key||!tag||await keyTag(prior.key)!==tag)return;
  if(doc.rows.some(r=>r.key===prior.key))return;
  return prior.key;
}
