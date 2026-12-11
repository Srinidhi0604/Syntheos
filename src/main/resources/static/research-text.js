// Render research text using DOM nodes; model output never becomes raw HTML.
function inlineText(parent,text){
  const pattern=/\*\*([^*]+)\*\*|`([^`]+)`|(https?:\/\/[^\s<>]+)|(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)/g;
  let end=0,match;
  while((match=pattern.exec(text))){parent.append(document.createTextNode(text.slice(end,match.index)));let node;
    if(match[1]){node=document.createElement('strong');node.textContent=match[1]}
    else if(match[2]){node=document.createElement('code');node.textContent=match[2]}
    else{node=document.createElement('a');node.textContent=match[0];node.href=(match[3]||'https://doi.org/'+match[4]).replace(/[.,;)]+$/,'');node.target='_blank';node.rel='noopener noreferrer'}
    parent.append(node);end=pattern.lastIndex;
  }
  parent.append(document.createTextNode(text.slice(end)));
}
document.querySelectorAll('pre').forEach(pre=>{
  const view=document.createElement('div');view.className='research-text';let list=null;
  for(const line of pre.textContent.split('\n')){
    if(!line.trim()){list=null;continue}
    const heading=line.match(/^(#{1,4})\s+(.+)/),bullet=line.match(/^[-•]\s+(.+)/);let node;
    if(heading){list=null;node=document.createElement('h'+Math.min(heading[1].length+1,4));inlineText(node,heading[2]);view.append(node)}
    else if(bullet){if(!list){list=document.createElement('ul');view.append(list)}node=document.createElement('li');inlineText(node,bullet[1]);list.append(node)}
    else{list=null;node=document.createElement('p');inlineText(node,line);view.append(node)}
  }
  pre.replaceWith(view);
});
