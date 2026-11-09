import React, { useRef } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Button } from '@/components/ui/Button';
import { Download, FileText } from 'lucide-react';

interface ResumePreviewProps {
  content: string;
  title?: string;
}

const customStyles = `
  .resume-document {
    font-family: 'Inter', 'Helvetica Neue', Helvetica, Arial, sans-serif;
    color: #333333;
    line-height: 1.6;
    font-size: 10.5pt;
    white-space: normal;
    word-break: normal;
    overflow-wrap: anywhere;
  }
  .resume-document h1 {
    font-size: 26pt;
    font-weight: 800;
    text-align: center;
    color: #111827;
    margin-top: 0;
    margin-bottom: 6pt;
    letter-spacing: -0.02em;
    text-transform: uppercase;
  }
  .resume-document h1 + p {
    text-align: center;
    font-size: 11pt;
    color: #4b5563;
    margin-bottom: 24pt;
    line-height: 1.5;
  }
  .resume-document h1 + p a {
    color: #4b5563;
    text-decoration: none;
    border-bottom: 1px solid transparent;
    transition: border-color 0.2s;
  }
  .resume-document h1 + p a:hover {
    border-color: #4b5563;
  }
  .resume-document h2 {
    font-size: 14pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #111827;
    border-bottom: 2px solid #e5e7eb;
    padding-bottom: 6pt;
    margin-top: 24pt;
    margin-bottom: 12pt;
  }
  .resume-document h3 {
    font-size: 12pt;
    font-weight: 700;
    color: #1f2937;
    margin-top: 14pt;
    margin-bottom: 4pt;
  }
  .resume-document h4 {
    font-size: 11pt;
    font-weight: 600;
    color: #4b5563;
    font-style: italic;
    margin-top: 0;
    margin-bottom: 8pt;
  }
  .resume-document p {
    margin-top: 0;
    margin-bottom: 10pt;
  }
  .resume-document ul {
    margin-top: 6pt;
    margin-bottom: 14pt;
    padding-left: 20pt;
    list-style-type: none;
  }
  .resume-document ul li {
    margin-bottom: 5pt;
    padding-left: 0;
    position: relative;
  }
  .resume-document ul li::before {
    content: "•";
    color: #9ca3af;
    position: absolute;
    left: -14pt;
    font-size: 12pt;
    line-height: 1.6;
  }
  .resume-document a {
    color: #2563eb;
    text-decoration: none;
  }
  .resume-document strong {
    font-weight: 700;
    color: #111827;
  }
`;

export function ResumePreview({ content, title = 'Resume' }: ResumePreviewProps) {
  const resumeRef = useRef<HTMLDivElement>(null);

  const handleDownloadPdf = async () => {
    if (!resumeRef.current) return;
    const html2pdf = (await import('html2pdf.js')).default;
    const opt: any = {
      margin: [15, 15, 15, 15],
      filename: `${title.replace(/\s+/g, '_')}.pdf`,
      image: { type: 'jpeg' as const, quality: 0.98 },
      html2canvas: { scale: 2, useCORS: true },
      jsPDF: { unit: 'mm', format: 'a4', orientation: 'portrait' },
    };
    html2pdf().set(opt).from(resumeRef.current).save();
  };

  const handleDownloadDoc = () => {
    if (!resumeRef.current) return;
    const header = `<html xmlns:o='urn:schemas-microsoft-com:office:office' xmlns:w='urn:schemas-microsoft-com:office:word' xmlns='http://www.w3.org/TR/REC-html40'>
    <head><meta charset='utf-8'><title>Export HTML To Doc</title>
    <style>
      body { font-family: 'Inter', 'Helvetica Neue', Helvetica, Arial, sans-serif; font-size: 10.5pt; line-height: 1.6; color: #333333; }
      h1 { font-size: 26pt; font-weight: 800; text-align: center; color: #111827; margin-top: 0; margin-bottom: 6pt; text-transform: uppercase; }
      p { margin-top: 0; margin-bottom: 10pt; }
      h1 + p { text-align: center; font-size: 11pt; color: #4b5563; margin-bottom: 24pt; }
      h2 { font-size: 14pt; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #111827; border-bottom: 2pt solid #e5e7eb; padding-bottom: 6pt; margin-top: 24pt; margin-bottom: 12pt; }
      h3 { font-size: 12pt; font-weight: 700; color: #1f2937; margin-top: 14pt; margin-bottom: 4pt; }
      h4 { font-size: 11pt; font-style: italic; color: #4b5563; margin-top: 0; margin-bottom: 8pt; }
      ul { margin-top: 6pt; margin-bottom: 14pt; padding-left: 20pt; }
      li { margin-bottom: 5pt; }
      a { color: #2563eb; text-decoration: none; }
    </style>
    </head><body>`;
    const footer = "</body></html>";
    const sourceHTML = header + resumeRef.current.innerHTML + footer;
    const source = 'data:application/vnd.ms-word;charset=utf-8,' + encodeURIComponent(sourceHTML);
    const fileDownload = document.createElement("a");
    document.body.appendChild(fileDownload);
    fileDownload.href = source;
    fileDownload.download = `${title.replace(/\s+/g, '_')}.doc`;
    fileDownload.click();
    document.body.removeChild(fileDownload);
  };

  return (
    <div className="space-y-4">
      <style dangerouslySetInnerHTML={{ __html: customStyles }} />
      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" onClick={handleDownloadDoc}>
          <FileText className="h-4 w-4 mr-2" />
          Download DOC
        </Button>
        <Button variant="primary" size="sm" onClick={handleDownloadPdf}>
          <Download className="h-4 w-4 mr-2" />
          Download PDF
        </Button>
      </div>
      <div className="overflow-x-auto bg-surface-raised p-6 rounded-xl border border-border-subtle flex justify-center shadow-inner">
        <div
          ref={resumeRef}
          className="bg-white text-black p-10 shadow-lg"
          style={{
            width: '210mm',
            minHeight: '297mm',
            maxWidth: '100%',
          }}
        >
          <div className="resume-document">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>
              {content}
            </ReactMarkdown>
          </div>
        </div>
      </div>
    </div>
  );
}
