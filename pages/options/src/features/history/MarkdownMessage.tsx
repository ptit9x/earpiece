import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';

const MarkdownMessage = ({ text }: { text: string }) => (
  <div className="min-w-0 space-y-3 break-words text-sm leading-relaxed [&_a]:text-[var(--ep-accent)] [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-[var(--ep-border)] [&_blockquote]:pl-3 [&_blockquote]:text-[var(--ep-muted)] [&_code]:rounded [&_code]:bg-[var(--ep-surface-2)] [&_code]:px-1 [&_code]:font-mono [&_h1]:text-xl [&_h1]:font-bold [&_h2]:text-lg [&_h2]:font-semibold [&_h3]:text-base [&_h3]:font-semibold [&_h4]:font-semibold [&_h5]:font-semibold [&_h6]:font-semibold [&_hr]:border-[var(--ep-border)] [&_li>ol]:mt-1 [&_li>ul]:mt-1 [&_li]:my-1 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-2 [&_pre]:overflow-x-auto [&_pre]:rounded-lg [&_pre]:bg-[var(--ep-surface-2)] [&_pre]:p-3 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:w-full [&_table]:border-collapse [&_td]:border [&_td]:border-[var(--ep-border)] [&_td]:px-3 [&_td]:py-2 [&_th]:border [&_th]:border-[var(--ep-border)] [&_th]:bg-[var(--ep-surface-2)] [&_th]:px-3 [&_th]:py-2 [&_th]:text-left [&_ul]:list-disc [&_ul]:pl-6">
    <Markdown
      remarkPlugins={[remarkGfm]}
      skipHtml
      disallowedElements={['img']}
      components={{
        a: ({ children, href }) => (
          <a href={href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        ),
        table: ({ children }) => (
          <div className="max-w-full overflow-x-auto">
            <table>{children}</table>
          </div>
        ),
      }}>
      {text}
    </Markdown>
  </div>
);

export default MarkdownMessage;
