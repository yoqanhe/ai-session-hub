import {Marked} from 'marked'
import DOMPurify from 'dompurify'

function literal(text) {
  return text.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;')
}

const parser = new Marked({
  gfm:true, breaks:true,
  renderer:{
    html: token => literal(token.text),
    image: token => literal('[图片：'+(token.text || '无描述')+']'),
    checkbox: token => token.checked ? '☑ ' : '☐ ',
  }
})

export function render(parent, text, openLink) {
  const root = document.createElement('div')
  root.className = 'markdown'
  try {
    const content = DOMPurify.sanitize(parser.parse(text), {
      RETURN_DOM_FRAGMENT:true,
      ALLOWED_TAGS:['p','br','hr','strong','em','del','h1','h2','h3','h4','h5','h6',
        'pre','code','blockquote','ul','ol','li','table','thead','tbody','tr','th','td','a'],
      ALLOWED_ATTR:['href','start','align'],
      ALLOW_DATA_ATTR:false, ALLOW_ARIA_ATTR:false,
    })
    for(const link of content.querySelectorAll('a')){
      const href=link.getAttribute('href') || ''
      if(!/^https?:\/\//i.test(href)){
        link.replaceWith(...link.childNodes)
        continue
      }
      link.title=href
      link.addEventListener('click',event=>{
        event.preventDefault()
        openLink(href)
      })
    }
    root.append(content)
  } catch {
    root.textContent=text
    root.classList.add('plain')
  }
  parent.append(root)
}
