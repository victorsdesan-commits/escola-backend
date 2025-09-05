const XLSX = require('xlsx');
const csv = require('csv-parser');
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs').promises;
const { Readable } = require('stream');

const prisma = new PrismaClient();

/**
 * Exportar alunos para Excel
 * @param {Object} filters - Filtros para busca de alunos
 * @returns {Buffer} - Buffer do arquivo Excel
 */
async function exportStudentsToExcel(filters = {}) {
  try {
    // Construir filtros para busca
    const where = {};
    
    if (filters.search) {
      where.OR = [
        { name: { contains: filters.search, mode: 'insensitive' } },
        { email: { contains: filters.search, mode: 'insensitive' } },
        { enrollment: { contains: filters.search, mode: 'insensitive' } }
      ];
    }
    
    if (filters.status) {
      where.status = filters.status;
    }
    
    if (filters.classId) {
      where.enrollments = {
        some: {
          classId: filters.classId,
          status: 'ACTIVE'
        }
      };
    }

    // Buscar alunos
    const students = await prisma.student.findMany({
      where,
      include: {
        enrollments: {
          where: { status: 'ACTIVE' },
          include: {
            class: {
              select: {
                name: true,
                year: true,
                semester: true,
                teacher: {
                  select: {
                    name: true,
                    subject: true
                  }
                }
              }
            }
          }
        }
      },
      orderBy: {
        name: 'asc'
      }
    });

    // Preparar dados para Excel
    const excelData = students.map(student => {
      const activeEnrollment = student.enrollments[0]; // Primeira matrícula ativa
      
      return {
        'COD. GUIA': student.enrollment,
        'NOME': student.name,
        'NASCIMENTO': student.birthDate ? student.birthDate.toLocaleDateString('pt-BR') : '',
        'CPF': student.cpf || '',
        'PAI': student.fatherName || '',
        'MÃE': student.motherName || '',
        'TURMA': activeEnrollment ? activeEnrollment.class.name : '',
        'TURNO': '', // Campo a ser implementado conforme necessário
        'ANO': activeEnrollment ? activeEnrollment.class.year.toString() : '',
        'RESPONSAVEL': student.responsibleName || ''
      };
    });

    // Criar workbook
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.json_to_sheet(excelData);
    
    // Configurar largura das colunas
    const columnWidths = [
      { wch: 15 }, // COD. GUIA
      { wch: 30 }, // NOME
      { wch: 15 }, // NASCIMENTO
      { wch: 15 }, // CPF
      { wch: 25 }, // PAI
      { wch: 25 }, // MÃE
      { wch: 20 }, // TURMA
      { wch: 12 }, // TURNO
      { wch: 8 },  // ANO
      { wch: 25 }  // RESPONSAVEL
    ];
    
    worksheet['!cols'] = columnWidths;
    
    // Adicionar worksheet ao workbook
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Alunos');
    
    // Gerar buffer do Excel
    const excelBuffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    
    return excelBuffer;
  } catch (error) {
    console.error('Erro ao exportar alunos para Excel:', error);
    throw new Error('Erro ao gerar arquivo Excel.');
  }
}

/**
 * Detectar tipo de arquivo baseado na extensão ou conteúdo
 * @param {Buffer} fileBuffer - Buffer do arquivo
 * @param {string} filename - Nome do arquivo
 * @returns {string} - Tipo do arquivo (xlsx, xls, csv)
 */
function detectFileType(fileBuffer, filename) {
  if (filename) {
    const ext = path.extname(filename).toLowerCase();
    if (ext === '.xlsx') return 'xlsx';
    if (ext === '.xls') return 'xls';
    if (ext === '.csv') return 'csv';
  }
  
  // Detectar por assinatura do arquivo
  const signature = fileBuffer.slice(0, 4);
  
  // Excel 2007+ (XLSX) - ZIP signature
  if (signature[0] === 0x50 && signature[1] === 0x4B) {
    return 'xlsx';
  }
  
  // Excel 97-2003 (XLS) - OLE signature
  if (signature[0] === 0xD0 && signature[1] === 0xCF) {
    return 'xls';
  }
  
  // Default para CSV se não conseguir detectar
  return 'csv';
}

/**
  * Processar arquivo CSV
  * @param {Buffer} fileBuffer - Buffer do arquivo CSV
  * @returns {Promise<Array>} - Array com os dados
  */
 function processCSVFile(fileBuffer) {
   return new Promise((resolve, reject) => {
     try {
       // Detectar encoding e converter para string
        let csvContent = fileBuffer.toString('utf8');
        
        // Se não conseguir decodificar como UTF-8, tentar latin1
        if (csvContent.includes('�')) {
          csvContent = fileBuffer.toString('latin1');
        }
        
        // Detectar separador (vírgula ou ponto e vírgula)
        const firstLine = csvContent.split('\n')[0];
        const separator = firstLine.includes(';') ? ';' : ',';
        
        // Processar manualmente o CSV
        const lines = csvContent.split('\n').filter(line => line.trim());
        
        if (lines.length === 0) {
          return resolve([]);
        }
        
        // Extrair cabeçalhos
        const headers = lines[0].split(separator).map(header => header.trim());
        
        const results = [];
        
        // Processar cada linha de dados (pular cabeçalho)
        for (let i = 1; i < lines.length; i++) {
          const line = lines[i].trim();
          if (!line) continue;
          
          const values = line.split(separator).map(value => value.trim());
          
          const rowData = {};
          headers.forEach((header, index) => {
            rowData[header] = values[index] || '';
          });
          
          results.push(rowData);
        }
       resolve(results);
     } catch (error) {
       console.error('Erro no processamento CSV:', error);
       reject(error);
     }
   });
 }

/**
 * Processar arquivo Excel (XLSX/XLS)
 * @param {Buffer} fileBuffer - Buffer do arquivo Excel
 * @returns {Array} - Array com os dados
 */
function processExcelFile(fileBuffer) {
  const workbook = XLSX.read(fileBuffer, { type: 'buffer' });
  const sheetName = workbook.SheetNames[0];
  const worksheet = workbook.Sheets[sheetName];
  return XLSX.utils.sheet_to_json(worksheet);
}

/**
 * Importar alunos de planilhas (Excel ou CSV)
 * @param {Buffer} fileBuffer - Buffer do arquivo
 * @param {string} filename - Nome do arquivo
 * @param {Object} options - Opções de importação
 * @returns {Object} - Resultado da importação
 */
async function importStudentsFromExcel(fileBuffer, filename = '', options = {}) {
  try {
    console.log('Iniciando importação de alunos...');
    console.log('Nome do arquivo:', filename);
    console.log('Tamanho do buffer:', fileBuffer.length);
    console.log('Opções:', options);
    
    const {
      updateExisting = false,
      defaultPassword = 'senha123',
      skipErrors = true
    } = options;

    // Detectar tipo de arquivo
    const fileType = detectFileType(fileBuffer, filename);
    console.log(`Importando arquivo: ${filename}, tipo: ${fileType}`);
    
    // Processar arquivo baseado no tipo
    let rawData;
    if (fileType === 'csv') {
      console.log('Processando arquivo CSV...');
      rawData = await processCSVFile(fileBuffer);
    } else {
      console.log('Processando arquivo Excel...');
      rawData = processExcelFile(fileBuffer);
    }
    
    console.log('Dados processados:', rawData ? rawData.length : 0, 'linhas');
    
    if (!rawData || rawData.length === 0) {
      throw new Error(`Arquivo ${fileType.toUpperCase()} está vazio ou não possui dados válidos.`);
    }

    const results = {
      total: rawData.length,
      success: 0,
      errors: 0,
      updated: 0,
      created: 0,
      errorDetails: []
    };

    // Processar cada linha
    for (let i = 0; i < rawData.length; i++) {
      const row = rawData[i];
      const rowNumber = i + 2; // +2 porque Excel começa em 1 e tem header
      
      try {
        // Validar campos obrigatórios (apenas NOME é obrigatório)
        const requiredFields = ['NOME'];
        const missingFields = requiredFields.filter(field => !row[field] || row[field].toString().trim() === '');
        
        if (missingFields.length > 0) {
          throw new Error(`Campos obrigatórios ausentes: ${missingFields.join(', ')}`);
        }

        // Preparar dados do aluno
        const studentData = {
          name: row['NOME'].toString().trim(),
          enrollment: row['COD. GUIA'] ? row['COD. GUIA'].toString().trim() : null,
          cpf: row['CPF'] ? row['CPF'].toString().trim() : null,
          fatherName: row['PAI'] ? row['PAI'].toString().trim() : null,
          motherName: row['MÃE'] ? row['MÃE'].toString().trim() : null,
          responsibleName: row['RESPONSAVEL'] ? row['RESPONSAVEL'].toString().trim() : null,
          status: 'ACTIVE'
        };

        // Processar data de nascimento
        if (row['NASCIMENTO']) {
          const birthDateStr = row['NASCIMENTO'].toString().trim();
          if (birthDateStr) {
            // Tentar diferentes formatos de data
            let birthDate = null;
            
            // Formato DD/MM/YYYY
            if (birthDateStr.includes('/')) {
              const [day, month, year] = birthDateStr.split('/');
              birthDate = new Date(year, month - 1, day);
            }
            // Formato YYYY-MM-DD
            else if (birthDateStr.includes('-')) {
              birthDate = new Date(birthDateStr);
            }
            // Formato de número do Excel (dias desde 1900-01-01)
            else if (!isNaN(birthDateStr)) {
              const excelDate = new Date((parseFloat(birthDateStr) - 25569) * 86400 * 1000);
              birthDate = excelDate;
            }
            
            if (birthDate && !isNaN(birthDate.getTime())) {
              studentData.birthDate = birthDate;
            }
          }
        }

        // Processar status
        if (row['Status']) {
          const statusMap = {
            'Ativo': 'ACTIVE',
            'Inativo': 'INACTIVE',
            'Formado': 'GRADUATED',
            'Desistente': 'DROPPED'
          };
          
          const statusValue = statusMap[row['Status']] || 'ACTIVE';
          studentData.status = statusValue;
        }

        // Gerar matrícula se não fornecida
        if (!studentData.enrollment) {
          const year = new Date().getFullYear();
          const lastStudent = await prisma.student.findFirst({
            where: {
              enrollment: {
                startsWith: year.toString()
              }
            },
            orderBy: {
              enrollment: 'desc'
            }
          });
          
          let nextNumber = 1;
          if (lastStudent) {
            const lastNumber = parseInt(lastStudent.enrollment.slice(-4));
            nextNumber = lastNumber + 1;
          }
          
          studentData.enrollment = `${year}${nextNumber.toString().padStart(4, '0')}`;
        }

        // Verificar se aluno já existe (por matrícula)
        const existingStudent = await prisma.student.findFirst({
          where: {
            enrollment: studentData.enrollment
          }
        });

        if (existingStudent) {
          if (updateExisting) {
            // Atualizar aluno existente
            await prisma.student.update({
              where: { id: existingStudent.id },
              data: studentData
            });
            
            results.updated++;
            results.success++;
          } else {
            throw new Error(`Aluno já existe com matrícula ${studentData.enrollment}`);
          }
        } else {
          // Criar novo aluno
          await prisma.student.create({
            data: studentData
          });
          
          results.created++;
          results.success++;
        }
      } catch (error) {
        results.errors++;
        results.errorDetails.push({
          row: rowNumber,
          data: row,
          error: error.message
        });
        
        if (!skipErrors) {
          throw new Error(`Erro na linha ${rowNumber}: ${error.message}`);
        }
      }
    }

    return results;
  } catch (error) {
    console.error('Erro ao importar alunos do Excel:', error);
    throw error;
  }
}

/**
 * Gerar template Excel para importação
 * @returns {Buffer} - Buffer do arquivo Excel template
 */
function generateImportTemplate() {
  try {
    // Dados de exemplo
    const templateData = [
      {
        'COD. GUIA': '20240001',
        'NOME': 'João Silva',
        'NASCIMENTO': '15/03/1995',
        'CPF': '123.456.789-00',
        'PAI': 'José Silva',
        'MÃE': 'Maria Silva',
        'TURMA': '1º Ano A',
        'TURNO': 'Manhã',
        'ANO': '2024',
        'RESPONSAVEL': 'José Silva'
      },
      {
        'COD. GUIA': '20240002',
        'NOME': 'Maria Santos',
        'NASCIMENTO': '22/07/1992',
        'CPF': '987.654.321-00',
        'PAI': 'Carlos Santos',
        'MÃE': 'Ana Santos',
        'TURMA': '2º Ano B',
        'TURNO': 'Tarde',
        'ANO': '2024',
        'RESPONSAVEL': 'Ana Santos'
      }
    ];

    // Criar workbook
    const workbook = XLSX.utils.book_new();
    
    // Criar worksheet com dados de exemplo
    const worksheet = XLSX.utils.json_to_sheet(templateData);
    
    // Configurar largura das colunas
    const columnWidths = [
      { wch: 15 }, // COD. GUIA
      { wch: 30 }, // NOME
      { wch: 15 }, // NASCIMENTO
      { wch: 15 }, // CPF
      { wch: 25 }, // PAI
      { wch: 25 }, // MÃE
      { wch: 20 }, // TURMA
      { wch: 12 }, // TURNO
      { wch: 8 },  // ANO
      { wch: 25 }  // RESPONSAVEL
    ];
    
    worksheet['!cols'] = columnWidths;
    
    // Adicionar worksheet ao workbook
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Alunos');
    
    // Criar worksheet com instruções
    const instructionsData = [
      { 'Campo': 'COD. GUIA', 'Obrigatório': 'Não', 'Formato': 'Texto', 'Observações': 'Se não informado, será gerado automaticamente' },
      { 'Campo': 'NOME', 'Obrigatório': 'Sim', 'Formato': 'Texto', 'Observações': 'Nome completo do aluno' },
      { 'Campo': 'NASCIMENTO', 'Obrigatório': 'Não', 'Formato': 'DD/MM/YYYY', 'Observações': 'Data de nascimento no formato brasileiro' },
      { 'Campo': 'CPF', 'Obrigatório': 'Não', 'Formato': 'XXX.XXX.XXX-XX', 'Observações': 'CPF do aluno (opcional)' },
      { 'Campo': 'PAI', 'Obrigatório': 'Não', 'Formato': 'Texto', 'Observações': 'Nome completo do pai' },
      { 'Campo': 'MÃE', 'Obrigatório': 'Não', 'Formato': 'Texto', 'Observações': 'Nome completo da mãe' },
      { 'Campo': 'TURMA', 'Obrigatório': 'Não', 'Formato': 'Texto', 'Observações': 'Nome da turma (será vinculada se existir)' },
      { 'Campo': 'TURNO', 'Obrigatório': 'Não', 'Formato': 'Texto', 'Observações': 'Manhã, Tarde ou Noite' },
      { 'Campo': 'ANO', 'Obrigatório': 'Não', 'Formato': 'YYYY', 'Observações': 'Ano letivo' },
      { 'Campo': 'RESPONSAVEL', 'Obrigatório': 'Não', 'Formato': 'Texto', 'Observações': 'Nome do responsável legal' }
    ];
    
    const instructionsWorksheet = XLSX.utils.json_to_sheet(instructionsData);
    instructionsWorksheet['!cols'] = [
      { wch: 20 },
      { wch: 15 },
      { wch: 25 },
      { wch: 50 }
    ];
    
    XLSX.utils.book_append_sheet(workbook, instructionsWorksheet, 'Instruções');
    
    // Gerar buffer do Excel
    const excelBuffer = XLSX.write(workbook, { type: 'buffer', bookType: 'xlsx' });
    
    return excelBuffer;
  } catch (error) {
    console.error('Erro ao gerar template Excel:', error);
    throw new Error('Erro ao gerar template Excel.');
  }
}

module.exports = {
  exportStudentsToExcel,
  importStudentsFromExcel,
  generateImportTemplate
};