const XLSX = require('xlsx');
const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const path = require('path');
const fs = require('fs').promises;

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
        'Matrícula': student.enrollment,
        'Nome': student.name,
        'Email': student.email,
        'Telefone': student.phone || '',
        'Data de Nascimento': student.birthDate ? student.birthDate.toLocaleDateString('pt-BR') : '',
        'Endereço': student.address || '',
        'Status': {
          'ACTIVE': 'Ativo',
          'INACTIVE': 'Inativo',
          'GRADUATED': 'Formado',
          'DROPPED': 'Desistente'
        }[student.status],
        'Turma Atual': activeEnrollment ? activeEnrollment.class.name : '',
        'Ano/Semestre': activeEnrollment ? `${activeEnrollment.class.year}/${activeEnrollment.class.semester}` : '',
        'Professor': activeEnrollment && activeEnrollment.class.teacher ? activeEnrollment.class.teacher.name : '',
        'Disciplina': activeEnrollment && activeEnrollment.class.teacher ? activeEnrollment.class.teacher.subject : '',
        'Data de Criação': student.createdAt.toLocaleDateString('pt-BR'),
        'Última Atualização': student.updatedAt.toLocaleDateString('pt-BR')
      };
    });

    // Criar workbook
    const workbook = XLSX.utils.book_new();
    const worksheet = XLSX.utils.json_to_sheet(excelData);
    
    // Configurar largura das colunas
    const columnWidths = [
      { wch: 15 }, // Matrícula
      { wch: 30 }, // Nome
      { wch: 30 }, // Email
      { wch: 15 }, // Telefone
      { wch: 15 }, // Data de Nascimento
      { wch: 40 }, // Endereço
      { wch: 12 }, // Status
      { wch: 20 }, // Turma Atual
      { wch: 15 }, // Ano/Semestre
      { wch: 25 }, // Professor
      { wch: 20 }, // Disciplina
      { wch: 15 }, // Data de Criação
      { wch: 15 }  // Última Atualização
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
 * Importar alunos do Excel
 * @param {Buffer} fileBuffer - Buffer do arquivo Excel
 * @param {Object} options - Opções de importação
 * @returns {Object} - Resultado da importação
 */
async function importStudentsFromExcel(fileBuffer, options = {}) {
  try {
    const {
      updateExisting = false,
      defaultPassword = 'senha123',
      skipErrors = true
    } = options;

    // Ler arquivo Excel
    const workbook = XLSX.read(fileBuffer, { type: 'buffer' });
    const sheetName = workbook.SheetNames[0];
    const worksheet = workbook.Sheets[sheetName];
    
    // Converter para JSON
    const rawData = XLSX.utils.sheet_to_json(worksheet);
    
    if (rawData.length === 0) {
      throw new Error('Arquivo Excel está vazio ou não possui dados válidos.');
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
        // Validar campos obrigatórios
        const requiredFields = ['Nome', 'Email'];
        const missingFields = requiredFields.filter(field => !row[field] || row[field].toString().trim() === '');
        
        if (missingFields.length > 0) {
          throw new Error(`Campos obrigatórios ausentes: ${missingFields.join(', ')}`);
        }

        // Preparar dados do aluno
        const studentData = {
          name: row['Nome'].toString().trim(),
          email: row['Email'].toString().trim().toLowerCase(),
          phone: row['Telefone'] ? row['Telefone'].toString().trim() : null,
          address: row['Endereço'] ? row['Endereço'].toString().trim() : null,
          status: 'ACTIVE'
        };

        // Processar data de nascimento
        if (row['Data de Nascimento']) {
          const birthDateStr = row['Data de Nascimento'].toString().trim();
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

        // Validar email
        const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
        if (!emailRegex.test(studentData.email)) {
          throw new Error('Email inválido.');
        }

        // Verificar se aluno já existe
        const existingStudent = await prisma.student.findFirst({
          where: {
            OR: [
              { email: studentData.email },
              { enrollment: row['Matrícula'] ? row['Matrícula'].toString().trim() : undefined }
            ].filter(condition => condition.enrollment !== undefined)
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
            throw new Error(`Aluno já existe com email ${studentData.email} ou matrícula ${row['Matrícula'] || 'N/A'}`);
          }
        } else {
          // Gerar matrícula se não fornecida
          if (!row['Matrícula']) {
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
          } else {
            studentData.enrollment = row['Matrícula'].toString().trim();
          }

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
        'Matrícula': '20240001',
        'Nome': 'João Silva',
        'Email': 'joao.silva@email.com',
        'Telefone': '(11) 99999-9999',
        'Data de Nascimento': '15/03/1995',
        'Endereço': 'Rua das Flores, 123 - Centro',
        'Status': 'Ativo'
      },
      {
        'Matrícula': '20240002',
        'Nome': 'Maria Santos',
        'Email': 'maria.santos@email.com',
        'Telefone': '(11) 88888-8888',
        'Data de Nascimento': '22/07/1992',
        'Endereço': 'Av. Principal, 456 - Jardim',
        'Status': 'Ativo'
      }
    ];

    // Criar workbook
    const workbook = XLSX.utils.book_new();
    
    // Criar worksheet com dados de exemplo
    const worksheet = XLSX.utils.json_to_sheet(templateData);
    
    // Configurar largura das colunas
    const columnWidths = [
      { wch: 15 }, // Matrícula
      { wch: 30 }, // Nome
      { wch: 30 }, // Email
      { wch: 15 }, // Telefone
      { wch: 18 }, // Data de Nascimento
      { wch: 40 }, // Endereço
      { wch: 12 }  // Status
    ];
    
    worksheet['!cols'] = columnWidths;
    
    // Adicionar worksheet ao workbook
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Alunos');
    
    // Criar worksheet com instruções
    const instructionsData = [
      { 'Campo': 'Matrícula', 'Obrigatório': 'Não', 'Formato': 'Texto', 'Observações': 'Se não informado, será gerado automaticamente' },
      { 'Campo': 'Nome', 'Obrigatório': 'Sim', 'Formato': 'Texto', 'Observações': 'Nome completo do aluno' },
      { 'Campo': 'Email', 'Obrigatório': 'Sim', 'Formato': 'Email válido', 'Observações': 'Deve ser único no sistema' },
      { 'Campo': 'Telefone', 'Obrigatório': 'Não', 'Formato': 'Texto', 'Observações': 'Formato livre' },
      { 'Campo': 'Data de Nascimento', 'Obrigatório': 'Não', 'Formato': 'DD/MM/YYYY', 'Observações': 'Formato brasileiro' },
      { 'Campo': 'Endereço', 'Obrigatório': 'Não', 'Formato': 'Texto', 'Observações': 'Endereço completo' },
      { 'Campo': 'Status', 'Obrigatório': 'Não', 'Formato': 'Ativo/Inativo/Formado/Desistente', 'Observações': 'Padrão: Ativo' }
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