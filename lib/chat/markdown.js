const MarkdownIt = require('markdown-it');
const sanitizeHtml = require('sanitize-html');

const markdown = new MarkdownIt({
  breaks: true,
  html: false,
  linkify: true,
  typographer: false
});

function renderChatMarkdown(source) {
  const rendered = markdown.render(String(source || ''));
  return sanitizeHtml(rendered, {
    allowedTags: [
      'p', 'br', 'strong', 'em', 's', 'blockquote', 'code', 'pre',
      'ul', 'ol', 'li', 'a', 'hr', 'h1', 'h2', 'h3', 'h4'
    ],
    allowedAttributes: {
      a: ['href', 'title', 'target', 'rel']
    },
    allowedSchemes: ['http', 'https', 'mailto'],
    transformTags: {
      a: sanitizeHtml.simpleTransform('a', {
        target: '_blank',
        rel: 'noopener noreferrer'
      }, true)
    }
  });
}

function markdownPreview(source, maxLength = 120) {
  const text = String(source || '')
    .replace(/```[\s\S]*?```/g, '[代码]')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '[图片]')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*_~`>#-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength - 1)}…` : text;
}

module.exports = {
  markdownPreview,
  renderChatMarkdown
};
