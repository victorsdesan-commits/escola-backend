const express = require('express');
const { body, query, validationResult } = require('express-validator');
const { PrismaClient } = require('@prisma/client');
const { authenticateToken, requireAdmin } = require('../middleware/auth');

const router = express.Router();
const prisma = new PrismaClient();

/**
 * GET /api/classes
 * Listar turmas com filtros e paginação
 */
router.get('/', [
  authenticateToken,
  query('page').optional().isInt({ min: 1 }).withMessage('Página deve ser um número positivo.'),
  query('limit').optional().isInt({ min: 1, max: 100 }).withMessage('Limite deve ser entre 1 e 100.'),
  query('search').optional().isLength({ min: 1 }).withMessage('Busca deve ter pelo menos 1 caractere.'),
  query('year').optional().isInt({ min: 2020, max: 2030 }).withMessage('Ano inválido.'),
  query('semester').optional().isInt({ min: 1, max: 2 }).withMessage('Semestre deve ser 1 ou 2.'),
  query('teacherId').optional().isUUID().withMessage('ID do professor inválido.'),
  query('status').optional().isIn(['ACTIVE', 'INACTIVE', 'COMPLETED']).withMessage('Status inválido.')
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
      search,
      year,
      semester,
      teacherId,
      status
    } = req.query;

    const skip = (parseInt(page) - 1) * parseInt(limit);
    const take = parseInt(limit);

    // Construir filtros
    const where = {};
    
    if (search) {
      where.OR = [
        { name: { contains: search, mode: 'insensitive' } },
        { description: { contains: search, mode: 'insensitive' } }
      ];
    }
    
    if (year) {
      where.year = parseInt(year);
    }
    
    if (semester) {
      where.semester = parseInt(semester);
    }
    
    if (teacherId) {
      where.teacherId = teacherId;
    }
    
    if (status) {
      where.status = status;
    }

    // Buscar turmas
    const [classes, total] = await Promise.all([
      prisma.class.findMany({
        where,
        skip,
        take,
        include: {
          teacher: {
            select: {
              id: true,
              name: true,
              email: true,
              subject: true
            }
          },
          _count: {
            select: {
              enrollments: {
                where: { status: 'ACTIVE' }
              }
            }
          }
        },
        orderBy: [{ year: 'desc' }, { semester: 'desc' }, { name: 'asc' }]
      }),
      prisma.class.count({ where })
    ]);

    const totalPages = Math.ceil(total / take);

    res.json({
      classes,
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
    console.error('Erro ao listar turmas:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/classes/:id
 * Obter turma por ID
 */
router.get('/:id', authenticateToken, async (req, res) => {
  try {
    const { id } = req.params;

    const classData = await prisma.class.findUnique({
      where: { id },
      include: {
        teacher: {
          select: {
            id: true,
            name: true,
            email: true,
            subject: true,
            phone: true
          }
        },
        enrollments: {
          where: { status: 'ACTIVE' },
          include: {
            student: {
              select: {
                id: true,
                name: true,
                email: true,
                enrollment: true,
                photoUrl: true,
                status: true
              }
            }
          },
          orderBy: {
            student: {
              name: 'asc'
            }
          }
        }
      }
    });

    if (!classData) {
      return res.status(404).json({
        error: 'Turma não encontrada.'
      });
    }

    res.json({ class: classData });
  } catch (error) {
    console.error('Erro ao buscar turma:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * POST /api/classes
 * Criar nova turma
 */
router.post('/', [
  authenticateToken,
  requireAdmin,
  body('name').isLength({ min: 2 }).withMessage('Nome deve ter pelo menos 2 caracteres.'),
  body('year').isInt({ min: 2020, max: 2030 }).withMessage('Ano inválido.'),
  body('semester').isInt({ min: 1, max: 2 }).withMessage('Semestre deve ser 1 ou 2.'),
  body('maxStudents').optional().isInt({ min: 1, max: 100 }).withMessage('Máximo de alunos deve ser entre 1 e 100.'),
  body('teacherId').optional().isUUID().withMessage('ID do professor inválido.'),
  body('status').optional().isIn(['ACTIVE', 'INACTIVE', 'COMPLETED']).withMessage('Status inválido.')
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
      name,
      description,
      year,
      semester,
      maxStudents = 30,
      teacherId,
      status = 'ACTIVE'
    } = req.body;

    // Verificar se professor existe (se fornecido)
    if (teacherId) {
      const teacher = await prisma.teacher.findUnique({
        where: { id: teacherId }
      });

      if (!teacher) {
        return res.status(400).json({
          error: 'Professor não encontrado.'
        });
      }

      if (teacher.status !== 'ACTIVE') {
        return res.status(400).json({
          error: 'Professor deve estar ativo para ser atribuído a uma turma.'
        });
      }
    }

    // Verificar se já existe turma com mesmo nome, ano e semestre
    const existingClass = await prisma.class.findFirst({
      where: {
        name,
        year,
        semester
      }
    });

    if (existingClass) {
      return res.status(400).json({
        error: 'Já existe uma turma com este nome no mesmo ano e semestre.'
      });
    }

    // Criar turma
    const classData = await prisma.class.create({
      data: {
        name,
        description: description || null,
        year,
        semester,
        maxStudents,
        teacherId: teacherId || null,
        status
      },
      include: {
        teacher: {
          select: {
            id: true,
            name: true,
            email: true,
            subject: true
          }
        },
        _count: {
          select: {
            enrollments: true
          }
        }
      }
    });

    res.status(201).json({
      message: 'Turma criada com sucesso.',
      class: classData
    });
  } catch (error) {
    console.error('Erro ao criar turma:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * PUT /api/classes/:id
 * Atualizar turma
 */
router.put('/:id', [
  authenticateToken,
  requireAdmin,
  body('name').optional().isLength({ min: 2 }).withMessage('Nome deve ter pelo menos 2 caracteres.'),
  body('year').optional().isInt({ min: 2020, max: 2030 }).withMessage('Ano inválido.'),
  body('semester').optional().isInt({ min: 1, max: 2 }).withMessage('Semestre deve ser 1 ou 2.'),
  body('maxStudents').optional().isInt({ min: 1, max: 100 }).withMessage('Máximo de alunos deve ser entre 1 e 100.'),
  body('teacherId').optional().isUUID().withMessage('ID do professor inválido.'),
  body('status').optional().isIn(['ACTIVE', 'INACTIVE', 'COMPLETED']).withMessage('Status inválido.')
], async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'Dados inválidos.',
        details: errors.array()
      });
    }

    const { id } = req.params;
    const {
      name,
      description,
      year,
      semester,
      maxStudents,
      teacherId,
      status
    } = req.body;

    // Verificar se turma existe
    const existingClass = await prisma.class.findUnique({
      where: { id }
    });

    if (!existingClass) {
      return res.status(404).json({
        error: 'Turma não encontrada.'
      });
    }

    // Verificar se professor existe (se fornecido)
    if (teacherId) {
      const teacher = await prisma.teacher.findUnique({
        where: { id: teacherId }
      });

      if (!teacher) {
        return res.status(400).json({
          error: 'Professor não encontrado.'
        });
      }

      if (teacher.status !== 'ACTIVE') {
        return res.status(400).json({
          error: 'Professor deve estar ativo para ser atribuído a uma turma.'
        });
      }
    }

    // Verificar conflito de nome (se alterado)
    if (name && (name !== existingClass.name || year !== existingClass.year || semester !== existingClass.semester)) {
      const nameConflict = await prisma.class.findFirst({
        where: {
          name: name || existingClass.name,
          year: year || existingClass.year,
          semester: semester || existingClass.semester,
          id: { not: id }
        }
      });

      if (nameConflict) {
        return res.status(400).json({
          error: 'Já existe uma turma com este nome no mesmo ano e semestre.'
        });
      }
    }

    // Verificar se novo maxStudents não é menor que alunos atuais
    if (maxStudents) {
      const currentStudents = await prisma.enrollment.count({
        where: {
          classId: id,
          status: 'ACTIVE'
        }
      });

      if (maxStudents < currentStudents) {
        return res.status(400).json({
          error: `Não é possível reduzir o máximo de alunos para ${maxStudents}. A turma já possui ${currentStudents} alunos matriculados.`
        });
      }
    }

    // Preparar dados de atualização
    const updateData = {};
    if (name !== undefined) updateData.name = name;
    if (description !== undefined) updateData.description = description || null;
    if (year !== undefined) updateData.year = year;
    if (semester !== undefined) updateData.semester = semester;
    if (maxStudents !== undefined) updateData.maxStudents = maxStudents;
    if (teacherId !== undefined) updateData.teacherId = teacherId || null;
    if (status !== undefined) updateData.status = status;

    // Atualizar turma
    const classData = await prisma.class.update({
      where: { id },
      data: updateData,
      include: {
        teacher: {
          select: {
            id: true,
            name: true,
            email: true,
            subject: true
          }
        },
        _count: {
          select: {
            enrollments: {
              where: { status: 'ACTIVE' }
            }
          }
        }
      }
    });

    res.json({
      message: 'Turma atualizada com sucesso.',
      class: classData
    });
  } catch (error) {
    console.error('Erro ao atualizar turma:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * DELETE /api/classes/:id
 * Excluir turma
 */
router.delete('/:id', [authenticateToken, requireAdmin], async (req, res) => {
  try {
    const { id } = req.params;

    // Verificar se turma existe
    const classData = await prisma.class.findUnique({
      where: { id },
      include: {
        enrollments: true
      }
    });

    if (!classData) {
      return res.status(404).json({
        error: 'Turma não encontrada.'
      });
    }

    // Verificar se turma tem alunos matriculados
    const activeEnrollments = await prisma.enrollment.count({
      where: {
        classId: id,
        status: 'ACTIVE'
      }
    });

    if (activeEnrollments > 0) {
      return res.status(400).json({
        error: 'Não é possível excluir turma com alunos matriculados. Remova ou transfira os alunos primeiro.'
      });
    }

    // Excluir turma (cascade irá remover enrollments)
    await prisma.class.delete({
      where: { id }
    });

    res.json({
      message: 'Turma excluída com sucesso.'
    });
  } catch (error) {
    console.error('Erro ao excluir turma:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

/**
 * GET /api/classes/years/list
 * Listar anos únicos das turmas
 */
router.get('/years/list', authenticateToken, async (req, res) => {
  try {
    const years = await prisma.class.findMany({
      select: {
        year: true
      },
      distinct: ['year'],
      orderBy: {
        year: 'desc'
      }
    });

    const yearList = years.map(c => c.year);

    res.json({ years: yearList });
  } catch (error) {
    console.error('Erro ao listar anos:', error);
    res.status(500).json({
      error: 'Erro interno do servidor.'
    });
  }
});

module.exports = router;