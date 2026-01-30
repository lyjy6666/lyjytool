'use client';

import { useState, useRef, ChangeEvent, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Upload, Download, FileText, Image as ImageIcon, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { jsPDF } from 'jspdf';
import Tesseract from 'tesseract.js';
import * as XLSX from 'xlsx';

// 动态导入 pdfjs-dist
let pdfjsLib: any = null;

const initPdfJs = async () => {
  if (!pdfjsLib) {
    pdfjsLib = await import('pdfjs-dist');
    // 配置 PDF.js worker
    pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdnjs.cloudflare.com/ajax/libs/pdf.js/${pdfjsLib.version}/pdf.worker.min.js`;
  }
  return pdfjsLib;
};

type InputType = 'image' | 'pdf' | 'document' | 'spreadsheet';
type OutputType = 'pdf' | 'image' | 'document' | 'spreadsheet';

interface ConversionOption {
  input: InputType;
  output: OutputType;
  label: string;
}

const conversionOptions: ConversionOption[] = [
  { input: 'image', output: 'pdf', label: '图片 → PDF' },
  { input: 'pdf', output: 'image', label: 'PDF → 图片' },
  { input: 'image', output: 'document', label: '图片 → 文档 (OCR)' },
  { input: 'document', output: 'pdf', label: '文档 → PDF' },
  { input: 'spreadsheet', output: 'pdf', label: '表格 → PDF' },
];

export default function DocumentConverter() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string>('');
  const [conversionType, setConversionType] = useState<ConversionOption>(conversionOptions[0]);
  const [isConverting, setIsConverting] = useState(false);
  const [conversionProgress, setConversionProgress] = useState(0);
  const [conversionStatus, setConversionStatus] = useState('');
  const [convertedUrl, setConvertedUrl] = useState<string>('');
  const [convertedFileName, setConvertedFileName] = useState<string>('');
  const [error, setError] = useState<string>('');
  const [isDownloading, setIsDownloading] = useState(false);
  const [downloadSuccess, setDownloadSuccess] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      setSelectedFile(file);
      const url = URL.createObjectURL(file);
      setPreviewUrl(url);
      setConvertedUrl('');
      setConvertedFileName('');
      setConversionProgress(0);
      setConversionStatus('');
      setError('');
      setDownloadSuccess(false);
    }
  };

  const convertImageToPDF = async (file: File): Promise<Blob> => {
    const pdf = new jsPDF();
    const img = await loadImage(file);
    
    const imgWidth = 210;
    const imgHeight = (img.height * imgWidth) / img.width;
    
    pdf.addImage(img, 'JPEG', 0, 0, imgWidth, imgHeight);
    return pdf.output('blob');
  };

  const convertPDFToImage = async (file: File): Promise<Blob> => {
    const pdfjs = await initPdfJs();
    const arrayBuffer = await file.arrayBuffer();
    const pdf = await pdfjs.getDocument({ data: arrayBuffer }).promise;
    const page = await pdf.getPage(1);
    
    const scale = 2;
    const viewport = page.getViewport({ scale });
    
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('2d');
    if (!context) throw new Error('无法创建 canvas 上下文');
    
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    
    await page.render({
      canvasContext: context,
      viewport: viewport,
      canvas: canvas,
    }).promise;
    
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('无法转换为图片'));
      }, 'image/png');
    });
  };

  const convertImageToDocument = async (file: File): Promise<Blob> => {
    setConversionStatus('正在识别文字...');
    setConversionProgress(10);
    
    const result = await Tesseract.recognize(file, 'chi_sim+eng', {
      logger: (m) => {
        if (m.status === 'recognizing text') {
          setConversionProgress(Math.round(m.progress * 100));
        }
      },
    });
    
    const text = result.data.text;
    
    // 创建HTML文件
    const htmlContent = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>OCR识别结果</title>
    <style>
        body {
            font-family: 'Microsoft YaHei', Arial, sans-serif;
            line-height: 1.8;
            max-width: 800px;
            margin: 0 auto;
            padding: 20px;
            background: #fff;
        }
        pre {
            white-space: pre-wrap;
            word-wrap: break-word;
        }
    </style>
</head>
<body>
    <pre>${text}</pre>
</body>
</html>`;
    
    return new Blob([htmlContent], { type: 'text/html' });
  };

  const convertDocumentToPDF = async (file: File): Promise<Blob> => {
    const text = await file.text();
    const pdf = new jsPDF();
    
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 20;
    const maxWidth = pageWidth - margin * 2;
    const lineHeight = 7;
    
    const lines = pdf.splitTextToSize(text, maxWidth);
    let y = margin;
    
    lines.forEach((line: string) => {
      if (y + lineHeight > pageHeight - margin) {
        pdf.addPage();
        y = margin;
      }
      pdf.text(line, margin, y);
      y += lineHeight;
    });
    
    return pdf.output('blob');
  };

  const convertSpreadsheetToPDF = async (file: File): Promise<Blob> => {
    const data = await file.arrayBuffer();
    const workbook = XLSX.read(data);
    const sheetName = workbook.SheetNames[0];
    const sheet = workbook.Sheets[sheetName];
    const jsonData = XLSX.utils.sheet_to_json(sheet, { header: 1 }) as any[][];
    
    if (!jsonData || jsonData.length === 0) throw new Error('表格为空');
    
    const pdf = new jsPDF();
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();
    const margin = 15;
    
    const cellWidth = (pageWidth - margin * 2) / jsonData[0].length;
    const cellHeight = 10;
    
    let y = margin;
    
    jsonData.forEach((row, rowIndex) => {
      if (y + cellHeight > pageHeight - margin) {
        pdf.addPage();
        y = margin;
      }
      
      row.forEach((cell, cellIndex) => {
        const x = margin + cellIndex * cellWidth;
        pdf.setFillColor(rowIndex === 0 ? 230 : 255, rowIndex === 0 ? 230 : 255, rowIndex === 0 ? 250 : 255);
        pdf.rect(x, y, cellWidth, cellHeight, 'F');
        pdf.setLineWidth(0.1);
        pdf.rect(x, y, cellWidth, cellHeight);
        
        pdf.setFontSize(9);
        pdf.setTextColor(0);
        const text = String(cell || '');
        const splitText = pdf.splitTextToSize(text, cellWidth - 2);
        if (splitText.length > 0) {
          pdf.text(splitText[0], x + 2, y + cellHeight - 3);
        }
      });
      
      y += cellHeight;
    });
    
    return pdf.output('blob');
  };

  const loadImage = (file: File): Promise<HTMLImageElement> => {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = URL.createObjectURL(file);
    });
  };

  const handleConvert = async () => {
    if (!selectedFile) return;

    setIsConverting(true);
    setConversionProgress(0);
    setConversionStatus('正在准备转换...');
    setError('');
    setConvertedUrl('');
    setDownloadSuccess(false);

    try {
      let blob: Blob;
      let extension = '';
      
      setConversionProgress(10);
      
      switch (conversionType.input) {
        case 'image':
          switch (conversionType.output) {
            case 'pdf':
              setConversionStatus('正在生成PDF...');
              blob = await convertImageToPDF(selectedFile);
              extension = 'pdf';
              break;
            case 'document':
              blob = await convertImageToDocument(selectedFile);
              extension = 'html';
              break;
            default:
              throw new Error('不支持的转换类型');
          }
          break;
          
        case 'pdf':
          switch (conversionType.output) {
            case 'image':
              setConversionStatus('正在提取页面...');
              blob = await convertPDFToImage(selectedFile);
              extension = 'png';
              break;
            default:
              throw new Error('不支持的转换类型');
          }
          break;
          
        case 'document':
          switch (conversionType.output) {
            case 'pdf':
              setConversionStatus('正在转换文档...');
              blob = await convertDocumentToPDF(selectedFile);
              extension = 'pdf';
              break;
            default:
              throw new Error('不支持的转换类型');
          }
          break;
          
        case 'spreadsheet':
          switch (conversionType.output) {
            case 'pdf':
              setConversionStatus('正在转换表格...');
              blob = await convertSpreadsheetToPDF(selectedFile);
              extension = 'pdf';
              break;
            default:
              throw new Error('不支持的转换类型');
          }
          break;
          
        default:
          throw new Error('不支持的输入类型');
      }
      
      setConversionProgress(100);
      setConversionStatus('转换完成！');
      
      const url = URL.createObjectURL(blob);
      setConvertedUrl(url);
      setConvertedFileName(`${selectedFile.name.split('.')[0]}_converted.${extension}`);
      
      setTimeout(() => {
        setIsConverting(false);
        setConversionProgress(0);
        setConversionStatus('');
      }, 500);
      
    } catch (e) {
      setError((e as Error).message);
      setIsConverting(false);
      setConversionProgress(0);
      setConversionStatus('');
    }
  };

  const handleDownload = () => {
    if (!convertedUrl || isDownloading) return;

    setIsDownloading(true);
    setDownloadSuccess(false);

    const link = document.createElement('a');
    link.href = convertedUrl;
    link.download = convertedFileName;
    link.click();

    setTimeout(() => {
      setIsDownloading(false);
      setDownloadSuccess(true);
      setTimeout(() => setDownloadSuccess(false), 2000);
    }, 1500);
  };

  const handleUploadClick = () => {
    fileInputRef.current?.click();
  };

  const getFileAccept = () => {
    switch (conversionType.input) {
      case 'image':
        return 'image/*';
      case 'pdf':
        return '.pdf';
      case 'document':
        return '.txt,.html,.md';
      case 'spreadsheet':
        return '.csv,.xlsx,.xls';
      default:
        return '*/*';
    }
  };

  return (
    <div className="space-y-6">
      {/* Conversion Type Selector */}
      <div className="rounded-xl border border-slate-200 bg-gradient-to-r from-orange-50 to-amber-50 p-4 dark:border-slate-700 dark:from-slate-900 dark:to-slate-800">
        <label className="mb-3 block text-sm font-semibold text-slate-700 dark:text-slate-300">
          选择转换类型
        </label>
        <Select 
          value={conversionOptions.indexOf(conversionType).toString()} 
          onValueChange={(value) => setConversionType(conversionOptions[parseInt(value)])}
        >
          <SelectTrigger className="border-slate-300 bg-white shadow-sm dark:border-slate-600 dark:bg-slate-900">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {conversionOptions.map((option, index) => (
              <SelectItem key={index} value={index.toString()}>
                {option.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {/* Upload Section */}
      <div
        className="group relative flex cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed border-slate-300 bg-gradient-to-br from-orange-50 to-amber-50 p-8 transition-all duration-300 hover:border-orange-400 hover:shadow-lg hover:shadow-orange-500/10 dark:from-slate-900 dark:to-slate-800 dark:border-slate-700 dark:hover:border-orange-500"
        onClick={handleUploadClick}
      >
        <div className="absolute inset-0 bg-gradient-to-br from-orange-500/5 to-amber-500/5 opacity-0 transition-opacity duration-300 group-hover:opacity-100 dark:from-orange-500/10 dark:to-amber-500/10"></div>
        <input
          ref={fileInputRef}
          type="file"
          accept={getFileAccept()}
          onChange={handleFileChange}
          className="hidden"
        />
        <div className="relative z-10 mb-3 rounded-full bg-gradient-to-br from-orange-500 to-amber-500 p-4 shadow-lg shadow-orange-500/25 transition-transform duration-300 group-hover:scale-110">
          <Upload className="h-8 w-8 text-white" />
        </div>
        <p className="relative z-10 text-sm font-semibold text-slate-800 dark:text-slate-200">
          点击上传文件
        </p>
        <p className="relative z-10 mt-1 text-xs text-slate-500 dark:text-slate-400">
          支持格式：{getFileAccept().replace(/,/g, '、')}
        </p>
      </div>

      {/* File Info */}
      {selectedFile && (
        <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-gradient-to-r from-slate-50 to-slate-100 px-4 py-3 dark:border-slate-700 dark:from-slate-900 dark:to-slate-800">
          <div className="rounded-lg bg-orange-500/10 p-2 dark:bg-orange-500/20">
            <FileText className="h-5 w-5 text-orange-600 dark:text-orange-400" />
          </div>
          <div className="flex-1">
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
              {selectedFile.name}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              {(selectedFile.size / 1024).toFixed(2)} KB
            </p>
          </div>
        </div>
      )}

      {/* Progress */}
      {isConverting && (
        <div className="space-y-3 rounded-xl border border-orange-200 bg-orange-50 p-4 dark:border-orange-800 dark:bg-orange-950/50">
          <div className="flex items-center justify-between">
            <span className="text-sm font-medium text-slate-700 dark:text-slate-300">
              {conversionStatus}
            </span>
            <span className="text-sm font-bold text-orange-600 dark:text-orange-400">
              {conversionProgress}%
            </span>
          </div>
          <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700">
            <div
              className="h-full bg-gradient-to-r from-orange-500 to-amber-500 transition-all duration-300"
              style={{ width: `${conversionProgress}%` }}
            ></div>
          </div>
        </div>
      )}

      {/* Error Message */}
      {error && (
        <div className="flex items-start gap-3 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700 dark:border-red-800 dark:bg-red-950/50 dark:text-red-400">
          <AlertCircle className="mt-0.5 h-5 w-5 flex-shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Convert Button */}
      {selectedFile && !isConverting && !convertedUrl && (
        <Button
          onClick={handleConvert}
          className="w-full bg-gradient-to-r from-orange-600 to-amber-600 text-white shadow-lg shadow-orange-500/25 transition-all duration-300 hover:scale-105 hover:-translate-y-0.5 hover:from-orange-700 hover:to-amber-700 hover:shadow-xl hover:shadow-orange-500/30"
        >
          <FileText className="mr-2 h-4 w-4" />
          开始转换
        </Button>
      )}

      {/* Download Section */}
      {convertedUrl && (
        <div className="space-y-4">
          <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-gradient-to-r from-green-50 to-emerald-50 px-4 py-3 dark:border-slate-700 dark:from-green-950/30 dark:to-emerald-950/30">
            <div className="rounded-lg bg-green-500/10 p-2 dark:bg-green-500/20">
              <CheckCircle2 className="h-5 w-5 text-green-600 dark:text-green-400" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                转换成功
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {convertedFileName}
              </p>
            </div>
          </div>
          <Button
            onClick={handleDownload}
            disabled={isDownloading}
            className="w-full bg-gradient-to-r from-green-600 to-emerald-600 text-white shadow-lg shadow-green-500/25 transition-all duration-300 hover:scale-105 hover:-translate-y-0.5 hover:from-green-700 hover:to-emerald-700 hover:shadow-xl hover:shadow-green-500/30 disabled:opacity-50"
          >
            {isDownloading ? (
              <>
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                下载中，请稍候...
              </>
            ) : downloadSuccess ? (
              <>
                <CheckCircle2 className="mr-2 h-4 w-4" />
                下载成功
              </>
            ) : (
              <>
                <Download className="mr-2 h-4 w-4" />
                下载文件
              </>
            )}
          </Button>
        </div>
      )}
    </div>
  );
}
