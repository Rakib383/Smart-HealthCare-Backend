import { IQueryConfig, IQueryParams, IQueryResult, PrismaCountArgs, PrismaFindManyArgs, PrismaModelDelegate, PrismaNumberFilter, PrismaStringFilter, PrismaWhereConditions } from "../interfaces/query.interface"


export class QueryBuilder<
    T,
    TWhereInput = Record<string, unknown>,
    TInclude = Record<string, unknown>
> {

    private query: PrismaFindManyArgs;
    private countQuery: PrismaCountArgs;
    private page: number = 1;
    private limit: number = 10;
    private skip: number = 0;
    // private sortBy: string = 'createdAt';
    // private sortOrder: 'asc' | 'desc' = 'desc';
    private selectFields: Record<string, unknown> | undefined;

    constructor(
        private model: PrismaModelDelegate,
        private queryParams: IQueryParams,
        private config: IQueryConfig = {}
    ) {
        this.query = {
            where: {},
            include: {},
            orderBy: {},
            skip: 0,
            take: 10,
        };

        this.countQuery = {
            where: {

            }
        }
    }

    search(): this {
        const { searchTerm } = this.queryParams;

        const { searchableFields } = this.config;

        if (searchTerm && searchableFields && searchableFields.length > 0) {
            const searchConditions: Record<string, unknown>[] = searchableFields.map((field) => {
                const stringFilter: PrismaStringFilter = {
                    contains: searchTerm,
                    mode: 'insensitive' as const,
                }

                return this.buildPathCondition(field, stringFilter)
            })

            const whereConditions = this.query.where as PrismaWhereConditions

            whereConditions.OR = searchConditions;

            const countWhereConditions = this.countQuery.where as PrismaWhereConditions;

            countWhereConditions.OR = searchConditions



        }

        return this
    }

    filter(): this {

        const { filterableFields } = this.config;
        const excludedField = ['searchTerm', 'page', 'limit', 'sortBy', 'sortOrder', 'fields', 'include', 'includes'];

        const filterParams: Record<string, unknown> = {};

        Object.keys(this.queryParams).forEach((key) => {
            if (!excludedField.includes(key)) {
                filterParams[key] = this.queryParams[key];
            }
        })

        const queryWhere = this.query.where as Record<string, unknown>;
        const countQueryWhere = this.countQuery.where as Record<string, unknown>;

        Object.keys(filterParams).forEach((key) => {
            const value = filterParams[key];

            if (value === undefined || value === "") {
                return;
            }

            const field = this.config.fieldAliases?.[key] ?? key;
            const isAllowedField = !filterableFields
                || filterableFields.length === 0
                || filterableFields.includes(key)
                || filterableFields.includes(field);


            // /doctors?user.name=John => { user: { name: 'John' } } from here
            if (field.includes(".")) {
                if (!isAllowedField) {
                    return;
                }

                const parsedValue = typeof value === 'object' && value !== null && !Array.isArray(value)
                    ? this.parseRangeFilter(value as Record<string, string | number>)
                    : this.parseFilterValue(value);
                this.assignPathCondition(queryWhere, field, parsedValue);
                this.assignPathCondition(countQueryWhere, field, parsedValue);
                return;
            }
            if (!isAllowedField) {
                return;
            }


            // Range filter parsing
            if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
                queryWhere[key] = this.parseRangeFilter(value as Record<string, string | number>);
                countQueryWhere[key] = this.parseRangeFilter(value as Record<string, string | number>);
                return;
            }

            //direct value parsing
            queryWhere[key] = this.parseFilterValue(value);
            countQueryWhere[key] = this.parseFilterValue(value);
        })
        return this;
    }

    paginate(): this {

        const page = Number(this.queryParams.page) || 1;
        const limit = Number(this.queryParams.limit) || 10;


        this.page = page;

        this.limit = limit;
        this.skip = (page - 1) * limit
        this.query.skip = this.skip
        this.query.take = this.limit;

        return this;


    }

    sort(): this {
        const sortBy = this.queryParams.sortBy || 'createdAt';
        const sortField = this.config.fieldAliases?.[sortBy] ?? sortBy;
        const sortOrder = this.queryParams.sortOrder === 'asc' ? 'asc' : 'desc';

        // this.sortBy = sortBy;
        // this.sortOrder = sortOrder;

        // /doctors?sortBy=user.name&sortOrder=asc => orderBy: { user: { name: 'asc' } }

        if (sortField.includes(".")) {
            const parts = sortField.split(".");

            if (parts.length === 2) {
                const [relation, nestedField] = parts;

                this.query.orderBy = {
                    [relation]: {
                        [nestedField]: sortOrder
                    }
                }
            } else if (parts.length === 3) {
                const [relation, nestedRelation, nestedField] = parts;

                this.query.orderBy = {
                    [relation]: {
                        [nestedRelation]: {
                            [nestedField]: sortOrder
                        }
                    }
                }
            } else {
                this.query.orderBy = {
                    [sortField]: sortOrder
                }
            }
        } else {
            this.query.orderBy = {
                [sortField]: sortOrder
            }
        }
        return this;
    }

    fields(): this {
        const fieldsParam = this.queryParams.fields;

        // no nested field selection for now, only direct fields

        if (fieldsParam && typeof fieldsParam === 'string') {

            const fieldsArray = fieldsParam.split(",").map(field => field.trim())
            this.selectFields = {}


            fieldsArray?.forEach((field) => {

                if (this.selectFields) {
                    const selectedField = this.config.fieldAliases?.[field] ?? field;
                    this.assignSelectionPath(this.selectFields, selectedField);
                }
            })


            this.query.select = this.selectFields as Record<string, boolean | Record<string, unknown>>;

            delete this.query.include
        }


        return this;
    }

    include(relation: TInclude): this {

        // if fields method is, include method will be ignored to prevent conflict between select and include

        if (this.selectFields) {
            return this
        }


        this.query.include = {
            ...(this.query.include as Record<string, unknown>), ...(relation as Record<string, unknown>)

        };


        return this;
    }

    where(condition: TWhereInput): this {

        this.query.where = this.deepMerge(this.query.where as Record<string, unknown>, condition as Record<string, unknown>);

        this.countQuery.where = this.deepMerge(this.countQuery.where as Record<string, unknown>, condition as Record<string, unknown>);

        return this;
    }

    async execute(): Promise<IQueryResult<T>> {
        const [total, data] = await Promise.all([
            this.model.count(this.countQuery as PrismaCountArgs),
            this.model.findMany(this.query as PrismaFindManyArgs)
        ])

        const totalPages = Math.ceil(total / this.limit);

        return {
            data: data as T[],
            meta: {
                page: this.page,
                limit: this.limit,
                total,
                totalPages,
            }
        }

    }

    getQuery(): PrismaFindManyArgs {
        return this.query;
    }

    async count(): Promise<number> {
        return await this.model.count(this.countQuery as Parameters<typeof this.model.count>[0]);
    }

    private deepMerge(
        target: Record<string, unknown>,
        source: Record<string, unknown>
    ): Record<string, unknown> {

        for (const key in source) {

            if ( source[key] && typeof source[key] === 'object' && !Array.isArray(source[key])) {

                if ( target[key] && typeof target[key] === 'object' && !Array.isArray(target[key])) {

                    this.deepMerge(target[key] as Record<string, unknown>,source[key] as Record<string, unknown>);

                } else {
                    target[key] = source[key];
                }

            } else {
                target[key] = source[key];
            }
        }

        return target;
    }

    private buildPathCondition(path: string, value: unknown): Record<string, unknown> {
        const parts = path.split(".");
        let condition: unknown = value;

        for (let index = parts.length - 1; index >= 0; index--) {

            const relationPath = parts.slice(0, index + 1).join(".");

            if (index < parts.length - 1 && this.config.arrayRelationPaths?.includes(relationPath)) {
                condition = { some: condition };
            }

            condition = { [parts[index]]: condition };
        }

        return condition as Record<string, unknown>;
    }

    private assignPathCondition(target: Record<string, unknown>, path: string, value: unknown): void {
        const parts = path.split(".");
        let current = target;

        parts.forEach((part, index) => {
            const relationPath = parts.slice(0, index + 1).join(".");
            const isLastPart = index === parts.length - 1;

            if (isLastPart) {
                current[part] = value;
                return;
            }

            const existing = current[part];
            const relation = existing && typeof existing === "object"
                ? existing as Record<string, unknown>
                : {};
            current[part] = relation;

            if (this.config.arrayRelationPaths?.includes(relationPath)) {
                const some = relation.some && typeof relation.some === "object"
                    ? relation.some as Record<string, unknown>
                    : {};
                relation.some = some;
                current = some;
            } else {
                current = relation;
            }
        });
    }

    private assignSelectionPath(target: Record<string, unknown>, path: string): void {
        const parts = path.split(".");
        let current = target;

        parts.forEach((part, index) => {
            if (index === parts.length - 1) {
                current[part] = true;
                return;
            }

            const relation = current[part] && typeof current[part] === "object" ? current[part] as Record<string, unknown> : {};
            const select = relation.select && typeof relation.select === "object" ? relation.select as Record<string, unknown> : {};
            relation.select = select;
            current[part] = relation;
            current = select;
        });
    }

    private parseFilterValue(value: unknown): unknown {

        if (value === 'true') {
            return true;
        }
        if (value === 'false') {
            return false
        }

        if (typeof value === 'string' && !isNaN(Number(value)) && value != "") {

            return Number(value)
        }

        if (Array.isArray(value)) {
            return {
                in: value.map((item) => this.parseFilterValue(item))
            }
        }

        return value

    }

    private parseRangeFilter(value: Record<string, string | number>): PrismaNumberFilter | PrismaStringFilter | Record<string, unknown> {

        const rangeQuery: Record<string, string | number | (string | number)[]> = {

        }

        Object.keys(value).forEach((operator) => {
            const operatorValue = value[operator]

            const parsedValue: string | number = typeof operatorValue === 'string' && !isNaN(Number(operatorValue)) ? Number(operatorValue) : operatorValue

            switch (operator) {
                case 'lt':
                case 'lte':
                case 'gt':
                case 'gte':
                case 'equals':
                case 'not':
                case 'contains':
                case 'startsWith':
                case 'endsWith':
                    rangeQuery[operator] = parsedValue;
                    break

                case 'in':
                case 'notIn':
                    if (Array.isArray(operatorValue)) {
                        rangeQuery[operator] = operatorValue
                    } else {
                        rangeQuery[operator] = [parsedValue]
                    }
                    break;
                default:
                    break;
            }


        });

        return Object.keys(rangeQuery).length > 0 ? rangeQuery : value;

    }

}