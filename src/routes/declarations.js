const express = require('express');
const { body, query, validationResult } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireAdmin } = require('../middleware/auth');
const puppeteer = require('puppeteer');
const handlebars = require('handlebars');
const fs = require('fs').promises;
const path = require('path');

const router = express.Router();
const prisma = new PrismaClient();

// Templates HTML para diferentes tipos de declaração
const templates = {
  enrollment: `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <title>Declaração de Matrícula</title>
        <style>
            body {
                font-family: Arial, sans-serif;
                margin: 40px;
                line-height: 1.6;
            }
            .header {
                text-align: center;
                margin-bottom: 40px;
            }
            .school-name {
                font-size: 24px;
                font-weight: bold;
                margin-bottom: 10px;
            }
            .document-title {
                font-size: 18px;
                font-weight: bold;
                margin: 30px 0;
                text-align: center;
            }
            .content {
                text-align: justify;
                margin: 30px 0;
            }
            .student-info {
                margin: 20px 0;
                padding: 15px;
                border: 1px solid #ddd;
                background-color: #f9f9f9;
            }
            .footer {
                margin-top: 60px;
                text-align: center;
            }
            .signature {
                margin-top: 80px;
                text-align: center;
            }
            .signature-line {
                border-top: 1px solid #000;
                width: 300px;
                margin: 0 auto;
                padding-top: 10px;
            }
        </style>
    </head>
    <body>
        <div class="header">
            <div class="school-name">{{schoolName}}</div>
            <div>{{schoolAddress}}</div>
            <div>{{schoolContact}}</div>
        </div>
        
        <div class="document-title">
            DECLARAÇÃO DE MATRÍCULA
        </div>
        
        <div class="content">
            <p>Declaramos para os devidos fins que o(a) aluno(a) abaixo identificado(a) encontra-se devidamente matriculado(a) nesta instituição de ensino:</p>
            
            <div class="student-info">
                <p><strong>Nome:</strong> {{student.name}}</p>
                <p><strong>Matrícula:</strong> {{student.enrollment}}</p>
                <p><strong>E-mail:</strong> {{student.email}}</p>
                {{#if student.phone}}<p><strong>Telefone:</strong> {{student.phone}}</p>{{/if}}
                <p><strong>Turma:</strong> {{class.name}}</p>
                <p><strong>Ano/Semestre:</strong> {{class.year}}/{{class.semester}}</p>
                {{#if class.teacher}}<p><strong>Professor(a):</strong> {{class.teacher.name}} - {{class.teacher.subject}}</p>{{/if}}
                <p><strong>Status da Matrícula:</strong> {{enrollmentStatus}}</p>
                <p><strong>Data da Matrícula:</strong> {{enrolledAt}}</p>
            </div>
            
            {{#if extraFields}}
            <div class="extra-info">
                {{#each extraFields}}
                <p><strong>{{@key}}:</strong> {{this}}</p>
                {{/each}}
            </div>
            {{/if}}
            
            <p>Esta declaração é válida para todos os fins legais.</p>
        </div>
        
        <div class="footer">
            <p>{{city}}, {{currentDate}}</p>
        </div>
        
        <div class="signature">
            <div class="signature-line">
                Secretaria Acadêmica
            </div>
        </div>
    </body>
    </html>
  `,
  
  attendance: `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <title>Declaração de Frequência</title>
        <style>
            body {
                font-family: Arial, sans-serif;
                margin: 40px;
                line-height: 1.6;
            }
            .header {
                text-align: center;
                margin-bottom: 40px;
            }
            .school-name {
                font-size: 24px;
                font-weight: bold;
                margin-bottom: 10px;
            }
            .document-title {
                font-size: 18px;
                font-weight: bold;
                margin: 30px 0;
                text-align: center;
            }
            .content {
                text-align: justify;
                margin: 30px 0;
            }
            .student-info {
                margin: 20px 0;
                padding: 15px;
                border: 1px solid #ddd;
                background-color: #f9f9f9;
            }
            .footer {
                margin-top: 60px;
                text-align: center;
            }
            .signature {
                margin-top: 80px;
                text-align: center;
            }
            .signature-line {
                border-top: 1px solid #000;
                width: 300px;
                margin: 0 auto;
                padding-top: 10px;
            }
        </style>
    </head>
    <body>
        <div class="header">
            <div class="school-name">{{schoolName}}</div>
            <div>{{schoolAddress}}</div>
            <div>{{schoolContact}}</div>
        </div>
        
        <div class="document-title">
            DECLARAÇÃO DE FREQUÊNCIA
        </div>
        
        <div class="content">
            <p>Declaramos para os devidos fins que o(a) aluno(a) abaixo identificado(a) possui frequência regular nesta instituição de ensino:</p>
            
            <div class="student-info">
                <p><strong>Nome:</strong> {{student.name}}</p>
                <p><strong>Matrícula:</strong> {{student.enrollment}}</p>
                <p><strong>E-mail:</strong> {{student.email}}</p>
                <p><strong>Turma:</strong> {{class.name}}</p>
                <p><strong>Ano/Semestre:</strong> {{class.year}}/{{class.semester}}</p>
                {{#if class.teacher}}<p><strong>Professor(a):</strong> {{class.teacher.name}} - {{class.teacher.subject}}</p>{{/if}}
                <p><strong>Período de Referência:</strong> {{#if extraFields.period}}{{extraFields.period}}{{else}}{{class.year}}/{{class.semester}}{{/if}}</p>
                <p><strong>Frequência:</strong> {{#if extraFields.attendance}}{{extraFields.attendance}}%{{else}}Regular{{/if}}</p>
            </div>
            
            {{#if extraFields}}
            <div class="extra-info">
                {{#each extraFields}}
                {{#unless (eq @key 'period')}}
                {{#unless (eq @key 'attendance')}}
                <p><strong>{{@key}}:</strong> {{this}}</p>
                {{/unless}}
                {{/unless}}
                {{/each}}
            </div>
            {{/if}}
            
            <p>Esta declaração é válida para todos os fins legais.</p>
        </div>
        
        <div class="footer">
            <p>{{city}}, {{currentDate}}</p>
        </div>
        
        <div class="signature">
            <div class="signature-line">
                Secretaria Acadêmica
            </div>
        </div>
    </body>
    </html>
  `,
  
  completion: `
    <!DOCTYPE html>
    <html>
    <head>
        <meta charset="UTF-8">
        <title>Declaração de Conclusão</title>
        <style>
            body {
                font-family: Arial, sans-serif;
                margin: 40px;
                line-height: 1.6;
            }
            .header {
                text-align: center;
                margin-bottom: 40px;
            }
            .school-name {
                font-size: 24px;
                font-weight: bold;
                margin-bottom: 10px;
            }
            .document-title {
                font-size: 18px;
                font-weight: bold;
                margin: 30px 0;
                text-align: center;
            }
            .content {
                text-align: justify;
                margin: 30px 0;
            }
            .student-info {
                margin: 20px 0;
                padding: 15px;
                border: 1px solid #ddd;
                background-color: #f9f9f9;
            }
            .footer {
                margin-top: 60px;
                text-align: center;
            }
            .signature {
                margin-top: 80px;
                text-align: center;
            }
            .signature-line {
                border-top: 1px solid #000;
                width: 300px;
                margin: 0 auto;
                padding-top: 10px;
            }
        </style>
    </head>
    <body>
        <div class="header">
            <div class="school-name">{{schoolName}}</div>
            <div>{{schoolAddress}}</div>
            <div>{{schoolContact}}</div>
        </div>
        
        <div class="document-title">
            DECLARAÇÃO DE CONCLUSÃO
        </div>
        
        <div class="content">
            <p>Declaramos para os devidos fins que o(a) aluno(a) abaixo identificado(a) concluiu com êxito o curso nesta instituição de ensino:</p>
            
            <div class="student-info">
                <p><strong>Nome:</strong> {{student.name}}</p>
                <p><strong>Matrícula:</strong> {{student.enrollment}}</p>
                <p><strong>E-mail:</strong> {{student.email}}</p>
                <p><strong>Turma:</strong> {{class.name}}</p>
                <p><strong>Ano/Semestre:</strong> {{class.year}}/{{class.semester}}</p>
                {{#if class.teacher}}<p><strong>Professor(a):</strong> {{class.teacher.name}} - {{class.teacher.subject}}</p>{{/if}}
                <p><strong>Data de Conclusão:</strong> {{#if extraFields.completionDate}}{{extraFields.completionDate}}{{else}}{{currentDate}}{{/if}}</p>
                {{#if extraFields.grade}}<p><strong>Nota Final:</strong> {{extraFields.grade}}</p>{{/if}}
            </div>
            
            {{#if extraFields}}
            <div class="extra-info">
                {{#each extraFields}}
                {{#unless (eq @key 'completionDate')}}
                {{#unless (eq @key 'grade')}}
                <p><strong>{{@key}}:</strong> {{this}}</p>
                {{/unless}}
                {{/unless}}
                {{/each}}
            </div>
            {{/if}}
            
            <p>Esta declaração é válida para todos os fins legais.</p>
        </div>
        
        <div class="footer">
            <p>{{city}}, {{currentDate}}</p>
        </div>
        
        <div class="signature">
            <div class="signature-line">
                Secretaria Acadêmica
            </div>
        </div>
    </body>
    </html>
  `
};

// Registrar helpers do Handlebars
handlebars.registerHelper('eq', function(a, b) {
  return a === b;
});

/**
 * POST /api/declarations/generate
 * Gerar declaração em PDF
 */
router.post('/generate', [
  authenticateToken,
  requireAdmin,
  body('studentId').isUUID().withMessage('ID do aluno inválido.'),
  body('template').isIn(['enrollment', 'attendance', 'completion']).withMessage('Template deve ser: enrollment, attendance ou completion.'),
  body('extraFields').optional().isObject().withMessage('Campos extras devem ser um objeto.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }

    const {
      studentId,
      template,
      extraFields = {}
    } = req.body;

    // Buscar dados do aluno e matrícula ativa
    const student = await prisma.student.findUnique({
      where: { id: studentId },
      include: {
        enrollments: {
          where: {
            status: 'ACTIVE'
          },
          include: {
            class: {
              include: {
                teacher: {
                  select: {
                    name: true,
                    subject: true
                  }
                }
              }
            }
          },
          orderBy: {
            enrolledAt: 'desc'
          },
          take: 1
        }
      }
    });

    if (!student) {
      return res.status(404).json({
        error: 'Aluno não encontrado.'
      });
    }

    if (student.enrollments.length === 0) {
      return res.status(400).json({
        error: 'Aluno não possui matrícula ativa.'
      });
    }

    const enrollment = student.enrollments[0];
    const classData = enrollment.class;

    // Preparar dados para o template
    const templateData = {
      schoolName: process.env.SCHOOL_NAME || 'Sistema de Gerenciamento Escolar',
      schoolAddress: process.env.SCHOOL_ADDRESS || 'Endereço da Escola',
      schoolContact: process.env.SCHOOL_CONTACT || 'Telefone: (00) 0000-0000 | Email: contato@escola.com',
      city: process.env.SCHOOL_CITY || 'Cidade',
      currentDate: new Date().toLocaleDateString('pt-BR'),
      student: {
        name: student.name,
        enrollment: student.enrollment,
        email: student.email,
        phone: student.phone
      },
      class: {
        name: classData.name,
        year: classData.year,
        semester: classData.semester,
        teacher: classData.teacher
      },
      enrollmentStatus: {
        'ACTIVE': 'Ativa',
        'INACTIVE': 'Inativa',
        'COMPLETED': 'Concluída',
        'DROPPED': 'Cancelada'
      }[enrollment.status],
      enrolledAt: enrollment.enrolledAt.toLocaleDateString('pt-BR'),
      extraFields
    };

    // Compilar template
    const templateHtml = templates[template];
    if (!templateHtml) {
      return res.status(400).json({
        error: 'Template não encontrado.'
      });
    }

    const compiledTemplate = handlebars.compile(templateHtml);
    const html = compiledTemplate(templateData);

    // Gerar PDF com Puppeteer
    const browser = await puppeteer.launch({
      headless: 'new',
      args: ['--no-sandbox', '--disable-setuid-sandbox']
    });
    
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: 'networkidle0' });
    
    const pdfBuffer = await page.pdf({
      format: 'A4',
      margin: {
        top: '20mm',
        right: '20mm',
        bottom: '20mm',
        left: '20mm'
      },
      printBackground: true
    });
    
    await browser.close();

    // Salvar declaração no banco de dados
    const declaration = await prisma.declaration.create({
      data: {
        studentId,
        type: template.toUpperCase(),
        content: JSON.stringify(templateData),
        generatedBy: req.user.id,
        generatedAt: new Date()
      }
    });

    // Definir nome do arquivo
    const fileName = `declaracao_${template}_${student.enrollment}_${Date.now()}.pdf`;
    
    // Configurar headers para download
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
    res.setHeader('Content-Length', pdfBuffer.length);
    
    // Enviar PDF
    res.send(pdfBuffer);

  } catch (error) {
    console.error('Erro ao gerar declaração:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/declarations
 * Listar declarações geradas
 */
router.get('/', [
  authenticateToken,
  query('page').optional().isInt({ min: 1 }).withMessage('Página deve ser um número positivo.'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limite deve ser entre 1 e 100.'),
  query('studentId').optional().isUUID().withMessage('ID do aluno inválido.'),
  query('type').optional().isIn(['ENROLLMENT', 'ATTENDANCE', 'COMPLETION']).withMessage('Tipo inválido.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Parâmetros inválidos.',
        details: errors.array()
      });
    }

    const {
      page = 1,
      limit = 10,
      studentId,
      type
    } = req.query;

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const take = parseInt(limit);

    // Construir filtros
    const where = {};
    
    if (studentId) {
      where.studentId = studentId;
    }
    
    if (type) {
      where.type = type;
    }

    // Buscar declarações
    const [declarations, total] = await Promise.all([
      prisma.declaration.findMany({
        where,
        skip,
        take,
        include: {
          student: {
            select: {
              id: true,
              name: true,
              enrollment: true
            }
          },
          generatedByUser: {
            select: {
              id: true,
              name: true,
              email: true
            }
          }
        },
        orderBy: {
          generatedAt: 'desc'
        }
      }),
      prisma.declaration.count({ where })
    ]);

    const totalPages = Math.ceil(total / take);

    res.json({
      declarations,
      pagination: {
        page: parseInt(page),
        limit: take,
        total,
        totalPages,
        hasNext: parseInt(page) < totalPages,
        hasPrev: parseInt(page) > 1
      }
    });
  } catch (error) {
    console.error('Erro ao listar declarações:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/declarations/:id
 * Obter declaração por ID
 */
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const declaration = await prisma.declaration.findUnique({
      where: { id },
      include: {
        student: {
          select: {
            id: true,
            name: true,
            enrollment: true,
            email: true
          }
        },
        generatedByUser: {
          select: {
            id: true,
            name: true,
            email: true
          }
        }
      }
    });

    if (!declaration) {
      return res.status(404).json({
        error: 'Declaração não encontrada.'
      });
    }

    res.json({ declaration });
  } catch (error) {
    console.error('Erro ao buscar declaração:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/declarations/templates/list
 * Listar templates disponíveis
 */
router.get('/templates/list', authenticateToken, async (req, res) => {
  try {
    const availableTemplates = [
      {
        id: 'enrollment',
        name: 'Declaração de Matrícula',
        description: 'Declara que o aluno está matriculado na instituição'
      },
      {
        id: 'attendance',
        name: 'Declaração de Frequência',
        description: 'Declara a frequência do aluno nas aulas'
      },
      {
        id: 'completion',
        name: 'Declaração de Conclusão',
        description: 'Declara que o aluno concluiu o curso'
      }
    ];

    res.json({ templates: availableTemplates });
  } catch (error) {
    console.error('Erro ao listar templates:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

module.exports = router;